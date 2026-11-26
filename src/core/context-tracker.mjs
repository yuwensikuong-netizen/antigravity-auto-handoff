import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  getConversation,
  getTrajectorySummaries,
  getGeneratorMetadata,
} from './ls-client.mjs';

const HEAD_BYTES = 16384;
const TAIL_BYTES = 65536;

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

function extractLatestGenWindow(genMetaResp) {
  const list = genMetaResp?.generatorMetadata;
  if (!Array.isArray(list)) return null;
  for (let i = list.length - 1; i >= 0; i--) {
    const entry = list[i];
    const cm = entry?.chatModel;
    const cw = cm?.chatStartMetadata?.contextWindowMetadata;
    const maxTokens = toCount(cw?.maxContextTokens);
    if (!cw || maxTokens <= 0) continue;
    const stepIndices = Array.isArray(entry.stepIndices)
      ? entry.stepIndices.map(Number).filter(Number.isFinite)
      : [];
    return {
      estimatedTokensUsed: toCount(cw.estimatedTokensUsed),
      maxContextTokens: maxTokens,
      inputTokens: toCount(cm?.usage?.inputTokens),
      cacheReadTokens: toCount(cm?.usage?.cacheReadTokens),
      outputTokens: toCount(cm?.usage?.outputTokens),
      model: String(cm?.responseModel || cm?.model || ''),
      genMaxStep: stepIndices.length > 0 ? Math.max(...stepIndices) : -1,
    };
  }
  return null;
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

  const sessionHitCache = new Map();
  const genMetaCache = new Map();

  function computeSessionCacheHit(conversationId, transcriptPath, stat) {
    const cacheKey = `${stat.mtimeMs}:${stat.size}`;
    const cached = sessionHitCache.get(conversationId);
    if (cached && cached.cacheKey === cacheKey) {
      return cached.sessionCacheHitPercent;
    }

    let totalInput = 0;
    let totalCacheRead = 0;
    try {
      const content = fs.readFileSync(transcriptPath, 'utf8');
      for (const rec of parseJsonLines(content)) {
        if (rec.type === 'PLANNER_RESPONSE') {
          totalInput += toCount(rec.input_tokens);
          totalCacheRead += toCount(rec.cache_read_tokens);
        }
      }
    } catch {
      return 0;
    }

    const denom = totalInput + totalCacheRead;
    const pct = denom > 0 ? Number(((totalCacheRead / denom) * 100).toFixed(1)) : 0;
    sessionHitCache.set(conversationId, { cacheKey, sessionCacheHitPercent: pct });
    return pct;
  }

  function resetCache() {
    sessionHitCache.clear();
    genMetaCache.clear();
  }

  async function getSessionSnapshot(conversationId, server) {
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
    let sessionCacheHitPercent = 0;

    if (stat && stat.size > 0) {
      const headLen = Math.min(HEAD_BYTES, stat.size);
      headRecords = parseJsonLines(readSliceUtf8(transcriptPath, 0, headLen));

      const tailOffset = Math.max(0, stat.size - TAIL_BYTES);
      const tailLen = stat.size - tailOffset;
      tailRecords = parseJsonLines(readSliceUtf8(transcriptPath, tailOffset, tailLen), {
        dropFirst: tailOffset > 0,
      });
      sessionCacheHitPercent = computeSessionCacheHit(conversationId, transcriptPath, stat);
    }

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
        if (rec.model) transcriptModel = String(rec.model);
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

    if (server && Number(server.httpPort) > 0 && conversationId) {
      const [convRes, trajRes] = await Promise.allSettled([
        getConversation(server, conversationId),
        getTrajectorySummaries(server),
      ]);
      if (convRes.status === 'fulfilled') conv = convRes.value;
      if (trajRes.status === 'fulfilled') {
        summary = trajRes.value?.trajectorySummaries?.[conversationId] || null;
      }

      const rpcStepCount = toCount(summary?.stepCount);
      const cachedGen = genMetaCache.get(conversationId);
      const shouldFetchGen =
        !cachedGen || (rpcStepCount > 0 ? cachedGen.stepCount !== rpcStepCount : false);

      if (shouldFetchGen) {
        try {
          const genResp = await getGeneratorMetadata(server, conversationId);
          genWindow = extractLatestGenWindow(genResp);
          genMetaCache.set(conversationId, { stepCount: rpcStepCount, window: genWindow });
        } catch {
          genWindow = cachedGen?.window || null;
        }
      } else {
        genWindow = cachedGen?.window || null;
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

    const model = transcriptModel || genWindow?.model || '';
    const maxTokens =
      genWindow?.maxContextTokens > 0 ? genWindow.maxContextTokens : fallbackMaxTokens(model);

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
