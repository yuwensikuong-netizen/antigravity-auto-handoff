import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { getDataDir } from './config.mjs';
import { cleanChildEnv } from './ls-client.mjs';

const TOOL_STEP_TYPES = new Set([
  'RUN_COMMAND',
  'VIEW_FILE',
  'LIST_DIRECTORY',
  'GREP_SEARCH',
  'SEARCH_WEB',
  'CODE_ACTION',
  'GENERATE_IMAGE',
  'INVOKE_SUBAGENT',
  'ASK_QUESTION',
  'GENERIC',
]);

const WRITE_TOOL_NAMES = new Set([
  'write_file',
  'edit_file',
  'replace_file_content',
  'multi_replace_file_content',
  'write_to_file',
]);

/**
 * Redact common API keys, Bearer tokens, private keys, CSRF tokens, and URL secret query params.
 * @param {string} text
 */
export function redactSecrets(text) {
  return String(text || '')
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{16,}/g, '[REDACTED]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}/g, '[REDACTED]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}/g, '[REDACTED]')
    .replace(/\bglpat-[A-Za-z0-9_-]{16,}/g, '[REDACTED]')
    .replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}/g, '[REDACTED]')
    .replace(/\bAIza[A-Za-z0-9_-]{20,}/g, '[REDACTED]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(ANTIGRAVITY_CSRF_TOKEN\s*=\s*)(["']?)[^\s"']+\2/gi, '$1$2[REDACTED]$2')
    .replace(/(x-(?:antigravity|codeium)-csrf-token\s*:\s*)[^\s"']+/gi, '$1[REDACTED]')
    .replace(/(x-handoff-token\s*:\s*)[^\s"']+/gi, '$1[REDACTED]')
    .replace(/([?&](?:access_token|api_key|token|key|secret)=)[^&#\s"'`<>]+/gi, '$1[REDACTED]');
}

function readJsonlSteps(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  const out = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === 'object') out.push(obj);
    } catch {
      // Skip malformed line
    }
  }
  return out;
}

function mergeTranscriptSteps(logsDir) {
  const byIndex = new Map();
  const unindexed = [];

  for (const fileName of ['transcript.jsonl', 'transcript_full.jsonl']) {
    const steps = readJsonlSteps(path.join(logsDir, fileName));
    for (const step of steps) {
      if (Number.isInteger(step.step_index)) {
        byIndex.set(step.step_index, step);
      } else {
        unindexed.push(step);
      }
    }
  }

  const sortedIndices = Array.from(byIndex.keys()).sort((a, b) => a - b);
  const merged = sortedIndices.map((idx) => byIndex.get(idx));
  return merged.concat(unindexed);
}

function extractUserRequestText(content) {
  let text = String(content || '');
  const startTag = '<USER_REQUEST>';
  const endTag = '</USER_REQUEST>';
  const startIdx = text.indexOf(startTag);
  if (startIdx !== -1) {
    const afterStart = text.slice(startIdx + startTag.length);
    const endIdx = afterStart.indexOf(endTag);
    text = endIdx !== -1 ? afterStart.slice(0, endIdx) : afterStart;
  }
  text = text
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/g, '')
    .replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/g, '');
  return text.trim();
}

function parseToolArgs(rawArgs) {
  if (!rawArgs) return {};
  if (typeof rawArgs === 'object') return rawArgs;
  if (typeof rawArgs === 'string') {
    try {
      const parsed = JSON.parse(rawArgs);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

function extractModifiedPathFromCall(toolCall) {
  const name = String(toolCall?.name || '').trim();
  if (!WRITE_TOOL_NAMES.has(name)) return '';
  const args = parseToolArgs(toolCall?.args);
  const candidate = args.Path || args.path || args.TargetFile || args.file_path || args.targetFile;
  if (typeof candidate !== 'string') return '';
  return candidate.replace(/^"+|"+$/g, '').trim();
}

function clip(text, maxLen = 2500) {
  const s = String(text || '').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen)}\n...[truncated ${s.length - maxLen} chars]`;
}

function collectGitStatuses(workspacePaths) {
  const out = [];
  if (!Array.isArray(workspacePaths)) return out;

  for (const wsPath of workspacePaths.slice(0, 3)) {
    if (typeof wsPath !== 'string' || !wsPath.trim()) continue;
    try {
      if (!fs.existsSync(wsPath)) continue;
      const status = execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--short'], {
        cwd: wsPath,
        timeout: 2000,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
        env: cleanChildEnv(),
      }).trim();
      out.push({ workspace: wsPath, status });
    } catch {
      // Non-git directory or timeout: safely skip
    }
  }
  return out;
}

/**
 * Deterministically build a structured, secret-redacted handoff prompt and save an archive copy.
 */
export function buildHandoffPackage({
  conversationId,
  title = '',
  projectId = '',
  model = '',
  handoffNumber = 0,
  workspacePaths = [],
  geminiAntigravityDir,
  dataDir,
}) {
  const baseAgyDir =
    typeof geminiAntigravityDir === 'string' && geminiAntigravityDir.trim()
      ? geminiAntigravityDir.trim()
      : typeof process.env.AGY_GEMINI_DIR === 'string' && process.env.AGY_GEMINI_DIR.trim()
        ? process.env.AGY_GEMINI_DIR.trim()
        : path.join(os.homedir(), '.gemini', 'antigravity');
  const resolvedDataDir =
    typeof dataDir === 'string' && dataDir.trim() ? dataDir.trim() : getDataDir();

  const logsDir = path.join(
    baseAgyDir,
    'brain',
    String(conversationId || ''),
    '.system_generated',
    'logs',
  );
  const steps = mergeTranscriptSteps(logsDir);

  const userMessages = [];
  const turns = [];
  let activeTurn = null;
  let pendingToolCalls = [];
  const modifiedFiles = [];
  const modifiedSet = new Set();
  const deadEnds = [];

  for (const step of steps) {
    const type = String(step.type || '');
    if (type === 'USER_INPUT') {
      pendingToolCalls = [];
      const text = extractUserRequestText(step.content);
      if (text) {
        userMessages.push({
          stepIndex: step.step_index,
          createdAt: step.created_at || '',
          text,
        });
        activeTurn = { user: text, assistant: '' };
        turns.push(activeTurn);
      }
    } else if (type === 'PLANNER_RESPONSE' && step.source === 'MODEL') {
      const content = String(step.content || '').trim();
      if (content) {
        if (activeTurn) {
          activeTurn.assistant = activeTurn.assistant
            ? `${activeTurn.assistant}\n\n${content}`
            : content;
        } else {
          turns.push({ user: '', assistant: content });
        }
      }
      pendingToolCalls = [];
      if (Array.isArray(step.tool_calls)) {
        for (const tc of step.tool_calls) {
          pendingToolCalls.push(tc);
          const filePath = extractModifiedPathFromCall(tc);
          if (filePath && !modifiedSet.has(filePath)) {
            modifiedSet.add(filePath);
            modifiedFiles.push(filePath);
          }
        }
      }
    } else if (type === 'ERROR_MESSAGE') {
      pendingToolCalls = [];
      const errText = String(step.error || step.content || '').trim();
      if (errText) {
        deadEnds.push({ tool: 'ERROR_MESSAGE', detail: clip(errText, 500) });
      }
    } else if (TOOL_STEP_TYPES.has(type)) {
      const matchedCall = pendingToolCalls.length > 0 ? pendingToolCalls.shift() : null;
      if (step.status === 'ERROR') {
        const toolName = matchedCall?.name || type.toLowerCase();
        const errText = String(step.error || step.content || 'Unknown tool error').trim();
        deadEnds.push({ tool: toolName, detail: clip(errText, 500) });
      }
    }
  }

  const carriedTail = turns.slice(-3);
  const gitStatuses = collectGitStatuses(workspacePaths);

  const parsedHandoffNum =
    Number.isFinite(Number(handoffNumber)) && Number(handoffNumber) > 0
      ? Math.floor(Number(handoffNumber))
      : 0;
  const headerLine =
    parsedHandoffNum > 0
      ? `# [auto-handoff #${parsedHandoffNum}] 自动续接交接单`
      : '# [auto-handoff] 自动续接交接单';

  const sections = [];
  sections.push(
    headerLine,
    '',
    '这是自动续接会话，请直接继续未完成工作，无需重复确认已完成的步骤。',
    '',
    '## 会话元信息',
    `- 原会话 ID: ${conversationId || 'unknown'}`,
    ...(parsedHandoffNum > 0 ? [`- 续接编号: #${parsedHandoffNum}`] : []),
    `- 标题: ${title || '(无标题)'}`,
    `- Project ID: ${projectId || '(未指定)'}`,
    `- 模型: ${model || '(默认)'}`,
    `- 工作区: ${Array.isArray(workspacePaths) && workspacePaths.length ? workspacePaths.join(', ') : '(未知)'}`,
  );

  sections.push('', '## 1. 原始任务目标与用户需求时间线');
  if (userMessages.length === 0) {
    sections.push('- （未提取到显式用户输入记录）');
  } else {
    sections.push(`- **原始目标**: ${clip(userMessages[0].text, 1200)}`);
    userMessages.forEach((m, i) => {
      sections.push(`- [需求 #${i + 1}] ${clip(m.text, 800)}`);
    });
  }

  sections.push('', '## 2. 最近 3 轮对话原话尾巴 (carriedTail)');
  if (carriedTail.length === 0) {
    sections.push('- （无历史对话尾巴）');
  } else {
    carriedTail.forEach((t, i) => {
      sections.push(`### 轮次 ${i + 1}`);
      if (t.user) {
        sections.push(`**用户**:\n${clip(t.user, 2000)}`);
      }
      if (t.assistant) {
        sections.push(`**助手**:\n${clip(t.assistant, 2000)}`);
      }
    });
  }

  sections.push('', '## 3. 已修改文件与工作区 Git 状态');
  if (modifiedFiles.length === 0) {
    sections.push('- 修改文件: （无工具写文件记录）');
  } else {
    for (const f of modifiedFiles) {
      sections.push(`- ${f}`);
    }
  }
  if (gitStatuses.length > 0) {
    for (const gs of gitStatuses) {
      sections.push(`- \`git status --short\` (${gs.workspace}):`);
      sections.push('```text');
      sections.push(gs.status || '(clean)');
      sections.push('```');
    }
  }

  sections.push('', '## 4. 失败记录与已排除死胡同 (Dead Ends)');
  if (deadEnds.length === 0) {
    sections.push('- （无工具报错或失败记录）');
  } else {
    for (const d of deadEnds.slice(-10)) {
      sections.push(`- [${d.tool}] ${d.detail}`);
    }
  }

  sections.push(
    '',
    '## 5. 接力执行指令',
    '请基于上述目标、最近 3 轮上下文、已修改文件与已排除的失败路径，立即从当前进度继续推进未完成任务。',
  );

  const promptText = redactSecrets(sections.join('\n'));

  const handoffsDir = path.join(resolvedDataDir, 'handoffs');
  fs.mkdirSync(handoffsDir, { recursive: true });
  const ts = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const cid8 = String(conversationId || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 8) || 'unknown';
  const archivePath = path.join(handoffsDir, `${ts}-${cid8}.md`);
  fs.writeFileSync(archivePath, promptText + '\n', { encoding: 'utf8', mode: 0o600 });

  return {
    promptText,
    archivePath,
    handoffNumber: parsedHandoffNum,
    summary: {
      userTurns: userMessages.length,
      modifiedFiles,
      errorsCount: deadEnds.length,
    },
  };
}
