import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const UUID_RE = /\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i;

/**
 * Clone baseEnv and strip ELECTRON_RUN_AS_NODE (case-insensitively on Windows)
 * so external non-Node tools never inherit Electron's Node mode.
 * @param {NodeJS.ProcessEnv} [baseEnv]
 * @param {{ platform?: string }} [options]
 */
export function cleanChildEnv(baseEnv = process.env, { platform = process.platform } = {}) {
  const src = baseEnv && typeof baseEnv === 'object' ? baseEnv : {};
  const cloned = { ...src };
  if (platform === 'win32') {
    for (const key of Object.keys(cloned)) {
      if (key.toUpperCase() === 'ELECTRON_RUN_AS_NODE') {
        delete cloned[key];
      }
    }
  } else {
    delete cloned.ELECTRON_RUN_AS_NODE;
  }
  return cloned;
}

function resolveGeminiAntigravityDir(geminiAntigravityDir) {
  if (typeof geminiAntigravityDir === 'string' && geminiAntigravityDir.trim()) {
    return geminiAntigravityDir.trim();
  }
  if (typeof process.env.AGY_GEMINI_DIR === 'string' && process.env.AGY_GEMINI_DIR.trim()) {
    return process.env.AGY_GEMINI_DIR.trim();
  }
  return path.join(os.homedir(), '.gemini', 'antigravity');
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function parseSemverTuple(ver) {
  const clean = String(ver || '0.0.0').split('-')[0];
  const parts = clean.split('.').map((n) => {
    const parsed = Number.parseInt(n, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  });
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

function compareSemverDesc(a, b) {
  const va = parseSemverTuple(a);
  const vb = parseSemverTuple(b);
  for (let i = 0; i < 3; i++) {
    if (vb[i] !== va[i]) return vb[i] - va[i];
  }
  return 0;
}

/**
 * Discover live Antigravity Language Server instances from daemon/hub_*.json.
 * Sorted by lsVersion desc, then file mtimeMs desc.
 * @param {string} [geminiAntigravityDir]
 */
export function discoverLanguageServers(geminiAntigravityDir) {
  const baseDir = resolveGeminiAntigravityDir(geminiAntigravityDir);
  const daemonDir = path.join(baseDir, 'daemon');

  let entries;
  try {
    entries = fs.readdirSync(daemonDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const results = [];
  for (const entry of entries) {
    if (!entry.isFile() || !/^hub_.*\.json$/i.test(entry.name)) continue;
    const filePath = path.join(daemonDir, entry.name);
    try {
      const stat = fs.statSync(filePath);
      const data = JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
      const pid = Number(data?.pid);
      const httpPort = Number(data?.httpPort);
      const httpsPort = Number(data?.httpsPort || 0);
      if (!isPidAlive(pid) || !Number.isInteger(httpPort) || httpPort <= 0) {
        continue;
      }
      results.push({
        pid,
        httpPort,
        httpsPort,
        lsVersion: String(data?.lsVersion || '0.0.0'),
        csrfToken: String(data?.csrfToken || ''),
        filePath,
        _mtimeMs: stat.mtimeMs,
      });
    } catch {
      // Ignore malformed or vanished hub files
    }
  }

  results.sort((a, b) => {
    const verCmp = compareSemverDesc(a.lsVersion, b.lsVersion);
    if (verCmp !== 0) return verCmp;
    return b._mtimeMs - a._mtimeMs;
  });

  return results.map(({ _mtimeMs, ...rest }) => rest);
}

/**
 * Send a direct Connect HTTP+JSON POST to local 127.0.0.1 Language Server (bypassing HTTP_PROXY).
 */
function postLocalRpc(server, rpcPath, body, { extraHeaders = {}, timeoutMs = 8000 } = {}) {
  if (!server || !Number.isInteger(Number(server.httpPort)) || Number(server.httpPort) <= 0) {
    return Promise.reject(new Error('Invalid language server info: missing httpPort'));
  }

  const payload = JSON.stringify(body ?? {});
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: Number(server.httpPort),
        path: rpcPath,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'Connect-Protocol-Version': '1',
          'x-antigravity-csrf-token': String(server.csrfToken || ''),
          ...extraHeaders,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          try {
            parsed = text ? JSON.parse(text) : {};
          } catch {
            parsed = null;
          }
          const status = res.statusCode || 0;
          if (status >= 200 && status < 300) {
            resolve(parsed ?? {});
          } else {
            const err = new Error(
              `RPC ${rpcPath} failed with HTTP ${status}${parsed?.message ? `: ${parsed.message}` : ''}`,
            );
            err.status = status;
            err.body = text;
            err.data = parsed;
            reject(err);
          }
        });
      },
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`RPC ${rpcPath} timed out after ${timeoutMs}ms`));
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

export async function getConversation(server, conversationId) {
  return postLocalRpc(server, '/product.v1.ConversationService/GetConversation', {
    conversationId,
  });
}

export async function listConversations(server, opts = {}) {
  return postLocalRpc(server, '/product.v1.ConversationService/ListConversations', {
    pageSize: 20,
    ...opts,
  });
}

export async function updateConversation(server, conversationId, annotations) {
  return postLocalRpc(server, '/product.v1.ConversationService/UpdateConversation', {
    conversationId,
    annotations,
  });
}

export async function getTrajectorySummaries(server) {
  return postLocalRpc(
    server,
    '/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories',
    {
      metadata: {
        ideName: 'antigravity',
        extensionName: 'antigravity',
        locale: 'zh-cn',
      },
    },
    {
      extraHeaders: {
        'X-Codeium-Csrf-Token': String(server?.csrfToken || ''),
      },
    },
  );
}

export async function getGeneratorMetadata(server, cascadeId) {
  return postLocalRpc(
    server,
    '/exa.language_server_pb.LanguageServerService/GetCascadeTrajectoryGeneratorMetadata',
    {
      metadata: {
        ideName: 'antigravity',
        extensionName: 'antigravity',
        locale: 'zh-cn',
      },
      cascadeId,
    },
    {
      extraHeaders: {
        'X-Codeium-Csrf-Token': String(server?.csrfToken || ''),
      },
    },
  );
}

function spawnWithStdin(cmd, args, stdinText, timeoutMs = 4000, { platform = process.platform } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      stdio: ['pipe', 'ignore', 'ignore'],
      windowsHide: true,
      env: cleanChildEnv(process.env, { platform }),
    });
    let settled = false;

    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(result);
    };

    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {}
      finish(new Error(`${cmd} timed out`));
    }, timeoutMs);

    child.on('error', (err) => {
      finish(err);
    });
    child.on('exit', (code, signal) => {
      if (code === 0) finish(null, { stdout: '', stderr: '' });
      else finish(new Error(`${cmd} exited with ${code !== null ? `code ${code}` : `signal ${signal}`}`));
    });

    if (child.stdin) {
      child.stdin.on('error', () => {});
      child.stdin.end(stdinText, 'utf8');
    }
  });
}

export async function copyTextToClipboard(text, execFileFn, { platform = process.platform } = {}) {
  const winPsCmd =
    '$sr = [System.IO.StreamReader]::new([Console]::OpenStandardInput(), [System.Text.Encoding]::UTF8); try { Set-Clipboard -Value ($sr.ReadToEnd()) } finally { $sr.Dispose() }';
  let candidates;
  if (platform === 'win32') {
    candidates = [
      ['powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', winPsCmd]],
      ['clip.exe', []],
    ];
  } else if (platform === 'darwin') {
    candidates = [['pbcopy', []]];
  } else {
    candidates = [
      ['xclip', ['-selection', 'clipboard']],
      ['wl-copy', []],
      ['xsel', ['--clipboard', '--input']],
    ];
  }

  const timeoutMs = platform === 'win32' ? 8000 : 4000;
  const childEnv = cleanChildEnv(process.env, { platform });
  let lastErr = null;
  for (const [cmd, args] of candidates) {
    try {
      if (execFileFn) {
        await execFileFn(cmd, args, {
          timeout: timeoutMs,
          input: text,
          windowsHide: true,
          env: childEnv,
        });
      } else {
        await spawnWithStdin(cmd, args, text, timeoutMs, { platform });
      }
      return { ok: true, cmd };
    } catch (err) {
      lastErr = err;
    }
  }
  return { ok: false, error: lastErr ? lastErr.message : 'No clipboard utility succeeded' };
}

export async function sendDesktopNotification(title, body, execFileFn, { platform = process.platform } = {}) {
  const runner = execFileFn || ((cmd, args, opts) => execFileAsync(cmd, args, opts));
  const cleanTitle = String(title || 'Antigravity Auto Handoff');
  const cleanBody = String(body || '');
  const baseEnv = cleanChildEnv(process.env, { platform });

  try {
    if (platform === 'win32') {
      const psScript = [
        '$ErrorActionPreference = "Stop";',
        'try {',
        '  $t = [string]$env:AGY_NOTIFY_TITLE;',
        '  $b = [string]$env:AGY_NOTIFY_BODY;',
        '  [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null;',
        '  [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null;',
        '  $xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02);',
        '  $nodes = $xml.GetElementsByTagName("text");',
        '  $nodes.Item(0).AppendChild($xml.CreateTextNode($t)) | Out-Null;',
        '  $nodes.Item(1).AppendChild($xml.CreateTextNode($b)) | Out-Null;',
        '  $toast = [Windows.UI.Notifications.ToastNotification]::new($xml);',
        '  $appId = "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe";',
        '  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast);',
        '} catch {',
        '  exit 1;',
        '}',
      ].join(' ');
      await runner(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
        {
          timeout: 8000,
          windowsHide: true,
          env: {
            ...baseEnv,
            AGY_NOTIFY_TITLE: cleanTitle,
            AGY_NOTIFY_BODY: cleanBody,
          },
        },
      );
      return true;
    }

    if (platform === 'darwin') {
      await runner(
        'osascript',
        ['-e', 'on run argv\ndisplay notification (item 2 of argv) with title (item 1 of argv)\nend run', cleanTitle, cleanBody],
        { timeout: 4000, env: baseEnv },
      );
      return true;
    }

    await runner('notify-send', ['-a', 'Antigravity Auto Handoff', cleanTitle, cleanBody], {
      timeout: 4000,
      windowsHide: true,
      env: baseEnv,
    });
    return true;
  } catch {
    return false;
  }
}

const MAX_CMD_FALLBACK_LENGTH = 8000;
const UNSAFE_CMD_ARG_RE = /[\r\n\0&|<>^%!"]/;

function tokenizeBatchCommandLine(line) {
  const tokens = [];
  let current = '';
  let inQuotes = false;
  let hasToken = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      hasToken = true;
    } else if (!inQuotes && /\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
    } else {
      current += ch;
      hasToken = true;
    }
  }
  if (inQuotes) return null;
  if (hasToken) tokens.push(current);
  return tokens;
}

/**
 * Inspect a simple Windows .bat/.cmd launcher wrapper (such as Antigravity's agentapi.bat)
 * and unwrap direct `.exe` invocations of the form `"...\target.exe" [fixed args] %*`.
 * Returns `{ command, prefixArgs }` when safe to invoke directly via execFile (bypassing cmd.exe),
 * or `null` if the batch file cannot be safely unwrapped.
 * @param {string} binPath
 */
export function unwrapWindowsBatchLauncher(binPath) {
  if (typeof binPath !== 'string' || !/\.(bat|cmd)$/i.test(binPath.trim())) {
    return null;
  }
  const cleanBin = binPath.trim();
  let raw;
  try {
    const stat = fs.statSync(cleanBin);
    if (!stat.isFile() || stat.size === 0 || stat.size > 16384) return null;
    raw = fs.readFileSync(cleanBin, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    return null;
  }

  const commandLines = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^@?echo\s+off$/i.test(line)) continue;
    if (/^@?rem(?:\s|$)/i.test(line)) continue;
    if (line.startsWith('::')) continue;
    if (/^@?(?:setlocal|endlocal)(?:\s|$)/i.test(line)) continue;
    if (/^@?chcp\s+\d+(?:\s*>\s*nul(?:\s+2>&1)?)?$/i.test(line)) continue;
    commandLines.push(line);
  }

  if (commandLines.length !== 1) return null;

  const cmdLine = commandLines[0].replace(/^@+/, '').trim();
  if (!/\s%\*$/.test(cmdLine)) return null;

  let beforeStar = cmdLine.replace(/\s+%\*$/, '').trim();
  if (!beforeStar) return null;

  const hadDp0 = /%~dp0/i.test(beforeStar);
  const isWinStyle = /^[A-Za-z]:[\\/]|^\\\\/.test(cleanBin) || cleanBin.includes('\\');
  if (hadDp0) {
    const pathMod = isWinStyle ? path.win32 : path.posix;
    const sep = isWinStyle ? '\\' : '/';
    const dir = pathMod.dirname(cleanBin);
    const dp0 = dir.endsWith(sep) ? dir : `${dir}${sep}`;
    beforeStar = beforeStar.replace(/%~dp0[\\/]?/gi, dp0);
  }

  const tokens = tokenizeBatchCommandLine(beforeStar);
  if (!tokens || tokens.length === 0) return null;

  let command = tokens[0];
  const prefixArgs = tokens.slice(1);
  if (!/\.exe$/i.test(command)) return null;
  if (/[%!<>|\r\n\0]/.test(command)) return null;
  if (prefixArgs.some((arg) => /[\r\n\0&|<>^%!]/.test(arg))) return null;

  if (hadDp0) {
    const isWinCommand = isWinStyle || /^[A-Za-z]:[\\/]|^\\\\/.test(command);
    if (isWinCommand) {
      command = path.win32.normalize(command);
    } else {
      command = path.posix.normalize(command.replace(/\\/g, '/'));
    }
  }

  return { command, prefixArgs };
}

function validateCmdFallbackArgs(bin, cliArgs) {
  let estimatedLength = String(bin || '').length + 32;
  for (const rawArg of cliArgs) {
    const arg = String(rawArg ?? '');
    if (UNSAFE_CMD_ARG_RE.test(arg)) {
      const err = new Error(
        'Cannot safely pass multi-line or shell-metacharacter arguments through Windows cmd.exe batch wrapper',
      );
      err.nonRetryable = true;
      throw err;
    }
    estimatedLength += arg.length + 3;
    if (estimatedLength > MAX_CMD_FALLBACK_LENGTH) {
      const err = new Error(
        `Command line exceeds safe Windows cmd.exe limit (${MAX_CMD_FALLBACK_LENGTH} chars)`,
      );
      err.nonRetryable = true;
      throw err;
    }
  }
}

export function resolveAgentApiBin(agentapiPath, geminiAntigravityDir, { platform = process.platform } = {}) {
  if (typeof agentapiPath === 'string' && agentapiPath.trim()) {
    return agentapiPath.trim();
  }
  const binDir = path.join(resolveGeminiAntigravityDir(geminiAntigravityDir), 'bin');
  const names =
    platform === 'win32'
      ? ['agentapi.exe', 'agentapi.cmd', 'agentapi.bat', 'agentapi']
      : ['agentapi'];
  for (const name of names) {
    const candidate = path.join(binDir, name);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return 'agentapi';
}

function extractConversationIdFromOutput(stdout) {
  const text = String(stdout || '').trim();
  if (!text) return '';
  try {
    const parsed = JSON.parse(text);
    const id = parsed?.conversation?.id || parsed?.conversationId || parsed?.id;
    if (typeof id === 'string' && id.trim()) return id.trim();
  } catch {
    // Fallback to UUID regex scan
  }
  const match = text.match(UUID_RE);
  return match ? match[1] : '';
}

/**
 * Dispatch a new handoff conversation using 3-tier fallback:
 * Tier 1: ConversationService/CreateConversation (auto-retrying without model if custom model fails)
 * Tier 2: agentapi CLI new-conversation
 * Tier 3: Clipboard copy + desktop notification
 */
export async function dispatchNewConversation({
  server,
  projectId,
  title,
  model,
  promptText,
  copyToClipboard = true,
  desktopNotify = true,
  execFileFn,
  agentapiPath,
  geminiAntigravityDir,
  platform = process.platform,
}) {
  const errors = [];

  // Tier 1: Direct RPC CreateConversation
  if (server && Number(server.httpPort) > 0) {
    const baseBody = {
      tags: ['auto-handoff'],
      prompt: [{ text: String(promptText || '') }],
    };
    if (typeof projectId === 'string' && projectId.trim()) {
      baseBody.projectId = projectId.trim();
    }
    if (typeof title === 'string' && title.trim()) {
      baseBody.title = title.trim();
    }

    const attemptRpc = async (includeModel) => {
      const body = includeModel && typeof model === 'string' && model.trim()
        ? { ...baseBody, model: model.trim() }
        : baseBody;
      return postLocalRpc(server, '/product.v1.ConversationService/CreateConversation', body, {
        timeoutMs: 12000,
      });
    };

    try {
      let resp;
      try {
        resp = await attemptRpc(Boolean(model));
      } catch (firstErr) {
        if (model && Number(firstErr?.status) >= 400) {
          resp = await attemptRpc(false);
        } else {
          throw firstErr;
        }
      }

      const newConversationId = String(resp?.conversation?.id || resp?.id || '');
      if (copyToClipboard) {
        await copyTextToClipboard(String(promptText || ''), execFileFn, { platform }).catch(() => {});
      }
      if (desktopNotify) {
        await sendDesktopNotification(
          'Antigravity 自动续接已创建新会话',
          newConversationId ? `新会话 ID: ${newConversationId}` : '已发送交接上下文到新窗口',
          execFileFn,
          { platform },
        );
      }
      return {
        ok: true,
        tier: 'rpc',
        newConversationId,
      };
    } catch (err) {
      errors.push(`rpc: ${err.message}`);
    }
  } else {
    errors.push('rpc: no active language server');
  }

  // Tier 2: agentapi CLI fallback
  const runner = execFileFn || ((cmd, args, opts) => execFileAsync(cmd, args, opts));
  const bin = resolveAgentApiBin(agentapiPath, geminiAntigravityDir, { platform });
  const buildArgs = (includeModel) => {
    const args = ['new-conversation'];
    if (includeModel && typeof model === 'string' && model.trim()) {
      args.push(`--model=${model.trim()}`);
    }
    if (typeof title === 'string' && title.trim()) {
      args.push(`--title=${title.trim()}`);
    }
    args.push(String(promptText || ''));
    return args;
  };
  const unwrappedBatch = platform === 'win32' ? unwrapWindowsBatchLauncher(bin) : null;
  const invokeAgentApi = (cliArgs) => {
    const opts = {
      timeout: 15000,
      windowsHide: true,
      env: cleanChildEnv(process.env, { platform }),
    };
    if (unwrappedBatch) {
      return runner(unwrappedBatch.command, [...unwrappedBatch.prefixArgs, ...cliArgs], opts);
    }
    const needsCmdShim =
      platform === 'win32' &&
      (/\.(bat|cmd)$/i.test(bin) || bin.toLowerCase() === 'agentapi');
    if (needsCmdShim) {
      validateCmdFallbackArgs(bin, cliArgs);
      return runner('cmd.exe', ['/d', '/s', '/c', 'call', bin, ...cliArgs], opts);
    }
    return runner(bin, cliArgs, opts);
  };

  try {
    let result;
    try {
      result = await invokeAgentApi(buildArgs(Boolean(model)));
    } catch (firstErr) {
      if (model && !firstErr?.nonRetryable) {
        result = await invokeAgentApi(buildArgs(false));
      } else {
        throw firstErr;
      }
    }

    const newConversationId = extractConversationIdFromOutput(result?.stdout);
    if (copyToClipboard) {
      await copyTextToClipboard(String(promptText || ''), execFileFn, { platform }).catch(() => {});
    }
    if (desktopNotify) {
      await sendDesktopNotification(
        'Antigravity 自动续接 (agentapi)',
        newConversationId ? `新会话 ID: ${newConversationId}` : '已通过 agentapi 创建新会话',
        execFileFn,
        { platform },
      );
    }
    return {
      ok: true,
      tier: 'agentapi',
      newConversationId,
    };
  } catch (err) {
    errors.push(`agentapi: ${err.message}`);
  }

  // Tier 3: Clipboard + desktop notification fallback
  let clipOk = false;
  if (copyToClipboard) {
    const clipRes = await copyTextToClipboard(String(promptText || ''), execFileFn, { platform });
    clipOk = clipRes.ok;
    if (!clipRes.ok && clipRes.error) {
      errors.push(`clipboard: ${clipRes.error}`);
    }
  }
  let notifyOk = false;
  if (desktopNotify) {
    notifyOk = await sendDesktopNotification(
      'Antigravity 上下文交接已就绪',
      clipOk ? '交接 Prompt 已复制到剪贴板，请新建会话粘贴继续' : '请从交接归档目录打开交接单继续',
      execFileFn,
      { platform },
    );
  }

  return {
    ok: clipOk || notifyOk,
    tier: 'clipboard',
    newConversationId: '',
    error: errors.join('; '),
  };
}
