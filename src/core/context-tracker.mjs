import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  buildModelCatalog,
  getCascadeTrajectory,
  getConversation,
  getGeneratorMetadata,
  getModelConfigData,
  getTrajectorySummaries,
  isShadowModel,
  resolveModelSpec,
} from './ls-client.mjs';

const HEAD_BYTES = 16384;
const TAIL_BYTES = 65536;
const MODEL_CATALOG_TTL_MS = 5 * 60 * 1000;
const MODEL_CATALOG_FAIL_TTL_MS = 30 * 1000;
const USER_SETTINGS_BLOCK_RE = /<USER_SETTINGS_CHANGE>([\s\S]*?)<\/USER_SETTINGS_CHANGE>/gi;
const MODEL_SELECTION_CHANGE_RE =
  /(?:changed|updated)\s+setting\s+`?Model Selection`?\s+from\s+.+?\s+to\s+([^\r\n]+?)(?:\.(?:\s|$)|$)/i;

function readSliceUtf8(filePath, offset, length) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(length);
    let totalRead = 0;
    while (totalRead < length) {
      const bytes = fs.readSync(fd, buf, totalRead, length - totalRead, offset + totalRead);
      if (bytes <= 0) break;
      totalRead += bytes;
    }
    return buf.subarray(0, totalRead).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

function parseJsonLines(text, { dropFirst = false } = {}) {
  let lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  if (dropFirst && lines.length > 0) {
    lines = lines.slice(1);
  }
  const records = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === 'object') {
        records.push(obj);
      }
    } catch {
      // Ignore partial or malformed JSONL lines
    }
  }
  return records;
}

function safeDecodeUriComponent(str) {
  try {
    return decodeURIComponent(str);
  } catch {
    return str;
  }
}

/**
 * Decode workspace entries (strings or LS workspace objects) into local filesystem paths.
 * Properly converts Windows drive-letter URIs (e.g. file:///c:/..., file:///C%3A/...) and
 * UNC URIs (file://server/share/...) while preserving POSIX URIs (file:///workspace/demo-app)
 * across all platforms.
 */
export function decodeWorkspacePaths(workspaces) {
  if (!Array.isArray(workspaces)) return [];
  const out = [];
  for (const ws of workspaces) {
    const rawUri =
      typeof ws === 'string'
        ? ws
        : ws?.workspaceFolderAbsoluteUri || ws?.uri || ws?.path || '';
    if (!rawUri) continue;
    try {
      if (/^file:\/\//i.test(rawUri)) {
        const u = new URL(rawUri);
        const decodedPath = safeDecodeUriComponent(u.pathname);
        let localPath = decodedPath;

        if (u.hostname && u.hostname.toLowerCase() !== 'localhost') {
          const uncHost = safeDecodeUriComponent(u.hostname);
          localPath = `\\\\${uncHost}${decodedPath.replace(/\//g, '\\')}`;
        } else if (/^\/[A-Za-z]:(?:\/|$)/.test(decodedPath)) {
          const stripped = decodedPath.slice(1);
          localPath = stripped.length === 2 ? `${stripped}\\` : stripped.replace(/\//g, '\\');
        }

        if (localPath && !out.includes(localPath)) out.push(localPath);
      } else if (!out.includes(rawUri)) {
        out.push(rawUri);
      }
    } catch {
      if (!out.includes(rawUri)) out.push(rawUri);
    }
  }
  return out;
}

function mapRunState(conv, summary) {
  const direct = conv?.state?.runState;
  if (
    direct === 'RUN_STATE_IDLE' ||
    direct === 'RUN_STATE_RUNNING' ||
    direct === 'RUN_STATE_CANCELLING'
  ) {
    return direct;
  }
  const st = String(summary?.status || '');
  if (st.includes('RUNNING')) return 'RUN_STATE_RUNNING';
  if (st.includes('CANCELLING')) return 'RUN_STATE_CANCELLING';
  if (st.includes('IDLE')) return 'RUN_STATE_IDLE';
  return 'UNKNOWN';
}

function fallbackMaxTokens(model) {
  return /gemini/i.test(String(model || '')) ? 524288 : 200000;
}

function toCount(val) {
  const n = Number(val ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Extract the latest `Model Selection` target value from any <USER_SETTINGS_CHANGE>
 * blocks inside a transcript record's content. Preserves dots inside version numbers
 * (e.g. "Claude Opus 5.5 (High)", "Gemini 3.8 Flash (High)").
 */
export function extractModelSelectionFromContent(content) {
  const text = String(content || '');
  if (!text.includes('USER_SETTINGS_CHANGE')) return '';
  let latest = '';
  USER_SETTINGS_BLOCK_RE.lastIndex = 0;
  let match;
  while ((match = USER_SETTINGS_BLOCK_RE.exec(text)) !== null) {
    const block = String(match[1] || '');
    const m = block.match(MODEL_SELECTION_CHANGE_RE);
    if (!m) continue;
    const candidate = String(m[1] || '').trim().replace(/\.$/, '').trim();
    if (candidate && !/^(?:none|\(none\)|null|undefined)$/i.test(candidate)) {
      latest = candidate;
    }
  }
  return latest;
}

function pickChatModelIdentifier(chatModel) {
  if (!chatModel || typeof chatModel !== 'object') return '';
  // Prefer exact enum (`MODEL_PLACEHOLDER_*`) or display label (`Gemini 4 Carbon (High)`)
  // over bare `responseModel` (`gemini-4-carbon`), which strips the effort tier suffix.
  const exact = String(chatModel.model || chatModel.usage?.model || '').trim();
  if (exact) return exact;
  const display = String(chatModel.modelDisplayName || '').trim();
  if (display) return display;
  return String(chatModel.responseModel || '').trim();
}

function isSameModelHint(a, b, catalog = null) {
  const sa = resolveModelSpec(a, catalog);
  const sb = resolveModelSpec(b, catalog);
  if (!sa.raw || !sb.raw) return false;
  if (sa.raw.toLowerCase() === sb.raw.toLowerCase()) return true;
  if (sa.modelId && sb.modelId && sa.modelId.toLowerCase() === sb.modelId.toLowerCase()) return true;
  if (sa.modelEnum && sb.modelEnum && sa.modelEnum.toLowerCase() === sb.modelEnum.toLowerCase()) return true;
  return false;
}

function matchesAnyModel(candidate, modelSet, catalog = null) {
  if (!candidate || !modelSet || modelSet.size === 0) return false;
  for (const m of modelSet) {
    if (isSameModelHint(candidate, m, catalog)) return true;
  }
  return false;
}

function extractLatestGenWindow(genMetaResp, catalog = null) {
  const list = genMetaResp?.generatorMetadata;
  if (!Array.isArray(list) || list.length === 0) return null;

  const executionModels = new Set();
  for (const entry of list) {
    const execM = String(entry?.plannerConfig?.planExecuteConfig?.executionModel || '').trim();
    if (execM) executionModels.add(execM);
  }

  let windowEntry = null;
  let shadowWindowEntry = null;
  let primaryPlannerConfigModel = '';
  let anyPlannerConfigModel = '';
  let primaryGenChatModel = '';
  let nonShadowGenChatModel = '';
  let anyGenChatModel = '';

  for (let i = list.length - 1; i >= 0; i--) {
    const entry = list[i];
    const cm = entry?.chatModel;
    const pc = entry?.plannerConfig;
    const chatModelRaw = pickChatModelIdentifier(cm);
    const chatModelSpec = resolveModelSpec(chatModelRaw, catalog);
    const chatIsShadow = isShadowModel(chatModelRaw) || isShadowModel(chatModelSpec.modelId);

    // 1. Context window metrics (prefer latest non-shadow entry with valid maxContextTokens)
    const cw = cm?.chatStartMetadata?.contextWindowMetadata;
    const maxTokens = toCount(cw?.maxContextTokens);
    if (cw && maxTokens > 0) {
      const stepIndices = Array.isArray(entry.stepIndices)
        ? entry.stepIndices.map(Number).filter(Number.isFinite)
        : [];
      const parsedWindow = {
        estimatedTokensUsed: toCount(cw.estimatedTokensUsed),
        maxContextTokens: maxTokens,
        inputTokens: toCount(cm?.usage?.inputTokens),
        cacheReadTokens: toCount(cm?.usage?.cacheReadTokens),
        outputTokens: toCount(cm?.usage?.outputTokens),
        model: chatModelRaw,
        genMaxStep: stepIndices.length > 0 ? Math.max(...stepIndices) : -1,
      };
      if (!chatIsShadow && !windowEntry) {
        windowEntry = parsedWindow;
      } else if (!shadowWindowEntry) {
        shadowWindowEntry = parsedWindow;
      }
    }

    // 2. plannerConfig model (modelName / planModel)
    const pcModel = String(pc?.modelName || pc?.planModel || '').trim();
    if (pcModel) {
      const pcSpec = resolveModelSpec(pcModel, catalog);
      const pcShadow = isShadowModel(pcModel) || isShadowModel(pcSpec.modelId);
      if (!anyPlannerConfigModel) anyPlannerConfigModel = pcModel;
      if (
        !primaryPlannerConfigModel &&
        !pcShadow &&
        !matchesAnyModel(pcModel, executionModels, catalog)
      ) {
        primaryPlannerConfigModel = pcModel;
      }
    }

    // 3. chatModel identifier (prefer non-shadow & non-executionModel offload)
    if (chatModelRaw) {
      if (!anyGenChatModel) anyGenChatModel = chatModelRaw;
      if (!chatIsShadow) {
        if (!nonShadowGenChatModel) nonShadowGenChatModel = chatModelRaw;
        if (!primaryGenChatModel && !matchesAnyModel(chatModelRaw, executionModels, catalog)) {
          primaryGenChatModel = chatModelRaw;
        }
      }
    }
  }

  const chosenWindow = windowEntry || shadowWindowEntry;
  const base = chosenWindow || {
    estimatedTokensUsed: 0,
    maxContextTokens: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    model: '',
    genMaxStep: -1,
  };

  return {
    ...base,
    executionModels,
    plannerConfigModel: primaryPlannerConfigModel || anyPlannerConfigModel,
    primaryGenChatModel: primaryGenChatModel || nonShadowGenChatModel,
    anyGenChatModel,
  };
}

function extractTrajectoryModelInfo(trajResp) {
  const traj = trajResp?.trajectory;
  if (!traj || typeof traj !== 'object') return null;

  const sc = traj?.metadata?.staticConfig;
  const staticModel = String(
    sc?.builtinAgent?.model ||
      sc?.cascadeConfig?.plannerConfig?.planModel ||
      sc?.cascadeConfig?.plannerConfig?.modelName ||
      '',
  ).trim();
  const steps = Array.isArray(traj.steps) ? traj.steps : [];
  const executionModels = new Set();
  let userPlanModel = '';
  let userPlanStepIndex = -1;

  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (!step || step.type !== 'CORTEX_STEP_TYPE_USER_INPUT') continue;
    const pc = step?.userInput?.userConfig?.plannerConfig;
    const execM = String(pc?.planExecuteConfig?.executionModel || '').trim();
    if (execM) executionModels.add(execM);

    if (!userPlanModel) {
      const requestedModel =
        typeof pc?.requestedModel === 'string'
          ? pc.requestedModel
          : pc?.requestedModel?.model || '';
      const specModel = step?.userInput?.userAgentSpec?.builtinAgent?.model || '';
      const candidate = String(
        pc?.planModel || pc?.modelName || requestedModel || specModel || '',
      ).trim();
      if (candidate) {
        userPlanModel = candidate;
        const metaIdx = Number(step?.metadata?.sourceTrajectoryStepInfo?.stepIndex);
        userPlanStepIndex = Number.isFinite(metaIdx) ? metaIdx : i;
      }
    }
  }

  return {
    staticModel,
    userPlanModel,
    userPlanStepIndex,
    executionModels,
  };
}

/**
 * Create a context tracker that combines local transcript.jsonl parsing with
 * stepCount-throttled Language Server RPC telemetry.
 */
export function createContextTracker({ geminiAntigravityDir } = {}) {
  const baseDir =
    typeof geminiAntigravityDir === 'string' && geminiAntigravityDir.trim()
      ? geminiAntigravityDir.trim()
      : typeof process.env.AGY_GEMINI_DIR === 'string' && process.env.AGY_GEMINI_DIR.trim()
        ? process.env.AGY_GEMINI_DIR.trim()
        : path.join(os.homedir(), '.gemini', 'antigravity');

  const transcriptFullCache = new Map();
  const genMetaCache = new Map();
  const trajectoryModelCache = new Map();
  const modelCatalogCache = new Map();

  function analyzeTranscriptFull(conversationId, transcriptPath, stat) {
    const cacheKey = `${stat.mtimeMs}:${stat.size}`;
    const cached = transcriptFullCache.get(conversationId);
    if (cached && cached.cacheKey === cacheKey) {
      return cached.analysis;
    }

    let totalInput = 0;
    let totalCacheRead = 0;
    let latestSettingsModel = '';
    let latestSettingsStepIndex = -1;
    let latestNonShadowPlannerModel = '';
    let latestNonShadowPlannerStepIndex = -1;
    let latestAnyPlannerModel = '';
    let latestAnyPlannerStepIndex = -1;
    const plannerModelsHistory = [];

    try {
      const content = fs.readFileSync(transcriptPath, 'utf8');
      const records = parseJsonLines(content);
      for (let i = 0; i < records.length; i++) {
        const rec = records[i];
        const stepIdx = Number.isFinite(Number(rec.step_index)) ? Number(rec.step_index) : i;

        const settingsModel = extractModelSelectionFromContent(rec.content);
        if (settingsModel) {
          latestSettingsModel = settingsModel;
          latestSettingsStepIndex = stepIdx;
        }

        if (rec.type === 'PLANNER_RESPONSE') {
          totalInput += toCount(rec.input_tokens);
          totalCacheRead += toCount(rec.cache_read_tokens);
          const m = String(rec.model || '').trim();
          if (m) {
            latestAnyPlannerModel = m;
            latestAnyPlannerStepIndex = stepIdx;
            if (!isShadowModel(m)) {
              latestNonShadowPlannerModel = m;
              latestNonShadowPlannerStepIndex = stepIdx;
              plannerModelsHistory.push({ model: m, stepIndex: stepIdx });
            }
          }
        }
      }
    } catch {
      return {
        sessionCacheHitPercent: 0,
        latestSettingsModel: '',
        latestSettingsStepIndex: -1,
        latestNonShadowPlannerModel: '',
        latestNonShadowPlannerStepIndex: -1,
        latestAnyPlannerModel: '',
        latestAnyPlannerStepIndex: -1,
        plannerModelsHistory: [],
      };
    }

    const denom = totalInput + totalCacheRead;
    const sessionCacheHitPercent =
      denom > 0 ? Number(((totalCacheRead / denom) * 100).toFixed(1)) : 0;

    const analysis = {
      sessionCacheHitPercent,
      latestSettingsModel,
      latestSettingsStepIndex,
      latestNonShadowPlannerModel,
      latestNonShadowPlannerStepIndex,
      latestAnyPlannerModel,
      latestAnyPlannerStepIndex,
      plannerModelsHistory,
    };
    transcriptFullCache.set(conversationId, { cacheKey, analysis });
    return analysis;
  }

  async function getCachedModelCatalog(server) {
    if (!server || !Number(server.httpPort)) return null;
    const key = `${server.httpPort}:${server.csrfToken || ''}`;
    const now = Date.now();
    const cached = modelCatalogCache.get(key);
    if (cached && now < cached.expiresAt) {
      return cached.catalog;
    }
    try {
      const data = await getModelConfigData(server, { timeoutMs: 3000 });
      const catalog = buildModelCatalog(data);
      modelCatalogCache.set(key, {
        catalog: catalog.size > 0 ? catalog : null,
        expiresAt: now + (catalog.size > 0 ? MODEL_CATALOG_TTL_MS : MODEL_CATALOG_FAIL_TTL_MS),
      });
      return catalog.size > 0 ? catalog : null;
    } catch {
      modelCatalogCache.set(key, {
        catalog: null,
        expiresAt: now + MODEL_CATALOG_FAIL_TTL_MS,
      });
      return null;
    }
  }

  function resetCache() {
    transcriptFullCache.clear();
    genMetaCache.clear();
    trajectoryModelCache.clear();
    modelCatalogCache.clear();
  }

  async function getSessionSnapshot(conversationId, server, options = {}) {
    const { includeTrajectoryModel = false } = options || {};
    const transcriptPath = path.join(
      baseDir,
      'brain',
      String(conversationId || ''),
      '.system_generated',
      'logs',
      'transcript.jsonl',
    );

    let stat = null;
    try {
      stat = fs.statSync(transcriptPath);
    } catch {
      stat = null;
    }

    let headRecords = [];
    let tailRecords = [];
    let fullAnalysis = {
      sessionCacheHitPercent: 0,
      latestSettingsModel: '',
      latestSettingsStepIndex: -1,
      latestNonShadowPlannerModel: '',
      latestNonShadowPlannerStepIndex: -1,
      latestAnyPlannerModel: '',
      latestAnyPlannerStepIndex: -1,
      plannerModelsHistory: [],
    };

    if (stat && stat.size > 0) {
      const headLen = Math.min(HEAD_BYTES, stat.size);
      headRecords = parseJsonLines(readSliceUtf8(transcriptPath, 0, headLen));

      const tailOffset = Math.max(0, stat.size - TAIL_BYTES);
      const tailLen = stat.size - tailOffset;
      tailRecords = parseJsonLines(readSliceUtf8(transcriptPath, tailOffset, tailLen), {
        dropFirst: tailOffset > 0,
      });
      fullAnalysis = analyzeTranscriptFull(conversationId, transcriptPath, stat);
    }

    const sessionCacheHitPercent = fullAnalysis.sessionCacheHitPercent;

    // Extract transcript tail metrics
    let transcriptModel = '';
    let transcriptInput = 0;
    let transcriptCacheRead = 0;
    let transcriptOutput = 0;
    let lastPlannerStepIndex = -1;
    let lastCheckpointStepIndex = -1;
    let maxTailStepIndex = -1;
    let userInputCount = 0;

    for (const rec of headRecords) {
      if (rec.type === 'USER_INPUT') userInputCount++;
    }

    let tailUserInputCount = 0;
    for (const rec of tailRecords) {
      const idx = Number.isFinite(Number(rec.step_index)) ? Number(rec.step_index) : -1;
      if (idx > maxTailStepIndex) maxTailStepIndex = idx;

      if (rec.type === 'USER_INPUT') {
        tailUserInputCount++;
      } else if (rec.type === 'PLANNER_RESPONSE') {
        lastPlannerStepIndex = idx >= 0 ? idx : lastPlannerStepIndex + 1;
        if (rec.model && !isShadowModel(rec.model)) transcriptModel = String(rec.model);
        transcriptInput = toCount(rec.input_tokens);
        transcriptCacheRead = toCount(rec.cache_read_tokens);
        transcriptOutput = toCount(rec.output_tokens);
      } else if (rec.type === 'CHECKPOINT') {
        lastCheckpointStepIndex = idx >= 0 ? idx : lastPlannerStepIndex + 1;
      }
    }

    // RPC enrichment (gracefully optional when server is unavailable)
    let conv = null;
    let summary = null;
    let genWindow = null;
    let modelCatalog = null;
    let trajModelInfo = null;

    if (server && Number(server.httpPort) > 0 && conversationId) {
      const [convRes, trajRes, catalogRes] = await Promise.allSettled([
        getConversation(server, conversationId),
        getTrajectorySummaries(server),
        getCachedModelCatalog(server),
      ]);
      if (convRes.status === 'fulfilled') conv = convRes.value;
      if (trajRes.status === 'fulfilled') {
        summary = trajRes.value?.trajectorySummaries?.[conversationId] || null;
      }
      if (catalogRes.status === 'fulfilled') {
        modelCatalog = catalogRes.value;
      }

      const rpcStepCount = toCount(summary?.stepCount);
      const cachedGen = genMetaCache.get(conversationId);
      const shouldFetchGen =
        !cachedGen || (rpcStepCount > 0 ? cachedGen.stepCount !== rpcStepCount : false);

      if (shouldFetchGen) {
        try {
          const genResp = await getGeneratorMetadata(server, conversationId);
          genWindow = extractLatestGenWindow(genResp, modelCatalog);
          genMetaCache.set(conversationId, { stepCount: rpcStepCount, window: genWindow });
        } catch {
          genWindow = cachedGen?.window || null;
        }
      } else {
        genWindow = cachedGen?.window || null;
      }

      // Fetch GetCascadeTrajectory (throttled by stepCount:lastUserInputStepIndex) when:
      // - explicitly requested before handoff (`includeTrajectoryModel: true`), OR
      // - Plan & Execute offloading is active (so USER_INPUT.userConfig.plannerConfig.planModel is needed), OR
      // - transcript lacks an explicit <USER_SETTINGS_CHANGE> (e.g. chained handoff staticConfig model).
      const hasPlanExecute = Boolean(
        summary?.annotations?.planExecute ||
          (genWindow?.executionModels && genWindow.executionModels.size > 0),
      );
      const needsTrajectoryModel =
        includeTrajectoryModel || hasPlanExecute || !fullAnalysis.latestSettingsModel;

      if (needsTrajectoryModel) {
        const trajKey = `${rpcStepCount}:${toCount(summary?.lastUserInputStepIndex)}`;
        const cachedTraj = trajectoryModelCache.get(conversationId);
        if (cachedTraj && cachedTraj.key === trajKey) {
          trajModelInfo = cachedTraj.info;
        } else {
          try {
            const fullTrajResp = await getCascadeTrajectory(server, conversationId, {
              timeoutMs: includeTrajectoryModel ? 6000 : 3500,
            });
            trajModelInfo = extractTrajectoryModelInfo(fullTrajResp);
            trajectoryModelCache.set(conversationId, { key: trajKey, info: trajModelInfo });
          } catch {
            trajModelInfo = cachedTraj?.info || null;
            trajectoryModelCache.set(conversationId, { key: trajKey, info: trajModelInfo });
          }
        }
      }
    }

    // Dual subagent detection: parentConversationId OR head record lacks USER_INPUT with [Message] timestamp=
    let isSubagent = false;
    let subagentReason = '';
    const parentId = conv?.metadata?.parentConversationId || summary?.parentCascadeId || '';
    if (parentId) {
      isSubagent = true;
      subagentReason = `parentConversationId:${parentId}`;
    } else if (headRecords.length > 0) {
      const first = headRecords[0];
      const hasUserInputInHead = headRecords.some((r) => r.type === 'USER_INPUT');
      const firstContent = String(first?.content || '');
      if (!hasUserInputInHead && first.type !== 'USER_INPUT' && firstContent.includes('[Message] timestamp=')) {
        isSubagent = true;
        subagentReason = 'transcript_system_message_head';
      }
    }

    // Resolve the active user-selected model with strict priority order:
    // 1. Explicit user model selection (USER_INPUT.userConfig.plannerConfig.planModel vs <USER_SETTINGS_CHANGE>)
    // 2. Pinned creation model (trajectory.metadata.staticConfig.builtinAgent.model — preserves chained handoffs)
    // 3. Generator metadata plannerConfig primary model (excluding shadow & Plan-Execute offloaded execution models)
    // 4. Latest non-shadow PLANNER_RESPONSE / genMeta chatModel (avoiding offloaded execution models if distinct)
    // 5. Last-resort shadow model fallback
    const allExecutionModels = new Set([
      ...(genWindow?.executionModels || []),
      ...(trajModelInfo?.executionModels || []),
    ]);

    let chosenRawModel = '';
    let modelSource = '';

    const uiPlanModel = trajModelInfo?.userPlanModel || '';
    const uiPlanStep = trajModelInfo?.userPlanStepIndex ?? -1;
    const settingsModel = fullAnalysis.latestSettingsModel || '';
    const settingsStep = fullAnalysis.latestSettingsStepIndex ?? -1;

    if (uiPlanModel && settingsModel) {
      if (settingsStep > uiPlanStep) {
        chosenRawModel = settingsModel;
        modelSource = 'user_settings_change';
      } else {
        chosenRawModel = uiPlanModel;
        modelSource = 'user_input_config';
      }
    } else if (uiPlanModel) {
      chosenRawModel = uiPlanModel;
      modelSource = 'user_input_config';
    } else if (settingsModel) {
      chosenRawModel = settingsModel;
      modelSource = 'user_settings_change';
    } else if (trajModelInfo?.staticModel) {
      chosenRawModel = trajModelInfo.staticModel;
      modelSource = 'static_config';
    } else if (
      genWindow?.plannerConfigModel &&
      !isShadowModel(genWindow.plannerConfigModel) &&
      !matchesAnyModel(genWindow.plannerConfigModel, allExecutionModels, modelCatalog)
    ) {
      chosenRawModel = genWindow.plannerConfigModel;
      modelSource = 'planner_config';
    } else {
      // Check transcript non-shadow PLANNER_RESPONSE models (avoiding known execution offload if a primary exists)
      let nonExecTranscriptModel = '';
      for (let i = fullAnalysis.plannerModelsHistory.length - 1; i >= 0; i--) {
        const m = fullAnalysis.plannerModelsHistory[i].model;
        if (!matchesAnyModel(m, allExecutionModels, modelCatalog)) {
          nonExecTranscriptModel = m;
          break;
        }
      }
      const bestTranscriptModel =
        nonExecTranscriptModel || fullAnalysis.latestNonShadowPlannerModel || transcriptModel;

      if (bestTranscriptModel) {
        chosenRawModel = bestTranscriptModel;
        modelSource = 'transcript_planner';
      } else if (genWindow?.primaryGenChatModel) {
        chosenRawModel = genWindow.primaryGenChatModel;
        modelSource = 'generator_metadata';
      } else if (genWindow?.plannerConfigModel) {
        chosenRawModel = genWindow.plannerConfigModel;
        modelSource = 'planner_config';
      } else if (fullAnalysis.latestAnyPlannerModel) {
        chosenRawModel = fullAnalysis.latestAnyPlannerModel;
        modelSource = 'shadow_fallback';
      } else if (genWindow?.anyGenChatModel || genWindow?.model) {
        chosenRawModel = genWindow.anyGenChatModel || genWindow.model;
        modelSource = 'shadow_fallback';
      }
    }

    const resolvedModel = resolveModelSpec(chosenRawModel, modelCatalog);
    const model = resolvedModel.modelId || resolvedModel.modelEnum || resolvedModel.raw || '';
    const modelEnum = resolvedModel.modelEnum || '';
    const modelDisplayName = resolvedModel.displayName || '';

    const maxTokens =
      genWindow?.maxContextTokens > 0
        ? genWindow.maxContextTokens
        : fallbackMaxTokens(model || modelDisplayName);

    const inputTokens = transcriptInput || genWindow?.inputTokens || 0;
    const cacheReadTokens = transcriptCacheRead || genWindow?.cacheReadTokens || 0;
    const outputTokens = transcriptOutput || genWindow?.outputTokens || 0;

    // Detect transient post-/compact CHECKPOINT state before next PLANNER_RESPONSE / genMetadata refresh
    const genMaxStep = genWindow?.genMaxStep ?? -1;
    const compactedRecently =
      lastCheckpointStepIndex >= 0 && lastCheckpointStepIndex > lastPlannerStepIndex;
    const genWindowStaleAfterCompact =
      lastCheckpointStepIndex >= 0 && genMaxStep >= 0 && genMaxStep < lastCheckpointStepIndex;

    let usedTokens = 0;
    if (compactedRecently) {
      usedTokens = 0;
    } else if (genWindowStaleAfterCompact) {
      usedTokens = transcriptInput + transcriptCacheRead;
    } else {
      const estimated = genWindow?.estimatedTokensUsed || 0;
      const actualSent = inputTokens + cacheReadTokens;
      usedTokens = Math.max(estimated, actualSent);
    }

    const percent =
      maxTokens > 0
        ? Number(Math.min(100, Math.max(0, (usedTokens / maxTokens) * 100)).toFixed(1))
        : 0;

    const stepDenom = inputTokens + cacheReadTokens;
    const stepCacheHitPercent =
      stepDenom > 0 ? Number(((cacheReadTokens / stepDenom) * 100).toFixed(1)) : 0;

    const stepCount =
      toCount(summary?.stepCount) || (maxTailStepIndex >= 0 ? maxTailStepIndex + 1 : 0);

    const updatedAtMs = stat
      ? stat.mtimeMs
      : conv?.state?.updateTime
        ? Date.parse(conv.state.updateTime) || Date.now()
        : Date.now();

    const exists = Boolean(stat || conv || summary);

    return {
      conversationId,
      exists,
      isSubagent,
      subagentReason,
      runState: mapRunState(conv, summary),
      projectId: String(conv?.metadata?.projectId || ''),
      title: String(
        conv?.annotations?.title ||
          conv?.state?.summary ||
          summary?.annotations?.title ||
          summary?.summary ||
          '',
      ),
      model,
      modelEnum,
      modelDisplayName,
      modelSource,
      workspacePaths: decodeWorkspacePaths(
        summary?.workspaces || summary?.trajectoryMetadata?.workspaces,
      ),
      usedTokens,
      maxTokens,
      percent,
      inputTokens,
      cacheReadTokens,
      outputTokens,
      stepCacheHitPercent,
      sessionCacheHitPercent,
      compactedRecently,
      stepCount,
      userInputCount: Math.max(userInputCount, tailUserInputCount),
      updatedAtMs,
    };
  }

  return {
    getSessionSnapshot,
    resetCache,
  };
}
