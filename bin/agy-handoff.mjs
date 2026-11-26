#!/usr/bin/env node
/**
 * Antigravity 自动续接助手 (agy-handoff) CLI 入口
 * 支持子命令: daemon, open-panel, doctor, status, trigger, install, install-desktop, uninstall
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { DEFAULT_CONFIG } from '../src/core/config.mjs';
import { cleanChildEnv } from '../src/core/ls-client.mjs';
import { stripJsoncComments } from '../src/daemon/cdp-client.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

function readPackageVersion() {
  try {
    const pkgPath = path.join(PROJECT_ROOT, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
      return pkg.version.trim();
    }
  } catch {
    // 回退默认版本
  }
  return '0.0.0';
}

/**
 * 解析命令行参数
 */
export function parseArgs(argv) {
  const args = argv.slice(2);
  let subcommand = 'help';
  const flags = {
    json: false,
    once: false,
    noOpen: false,
    openPanel: false,
    noSystemd: false,
    noAutostart: false,
    noLnk: false,
    noRepoDesktop: false,
    withDesktopShortcut: false,
    purgeData: false,
    yes: false,
    simulate: false,
    copyOnly: false,
    cancel: false,
    snooze: false,
    cid: '',
    home: '',
    geminiDir: '',
    nodeBin: '',
    platform: '',
  };
  const passthrough = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('-') && subcommand === 'help' && i === 0) {
      subcommand = a;
      continue;
    }
    if (a === '--help' || a === '-h') {
      subcommand = 'help';
    } else if (a === '--version' || a === '-v') {
      subcommand = 'version';
    } else if (a === '--json') {
      flags.json = true;
    } else if (a === '--once') {
      flags.once = true;
    } else if (a === '--no-open') {
      flags.noOpen = true;
    } else if (a === '--open-panel') {
      flags.openPanel = true;
      passthrough.push(a);
    } else if (a === '--no-systemd') {
      flags.noSystemd = true;
      passthrough.push(a);
    } else if (a === '--no-autostart') {
      flags.noAutostart = true;
    } else if (a === '--no-lnk') {
      flags.noLnk = true;
    } else if (a === '--no-repo-desktop') {
      flags.noRepoDesktop = true;
      passthrough.push(a);
    } else if (a === '--with-desktop-shortcut') {
      flags.withDesktopShortcut = true;
      passthrough.push(a);
    } else if (a === '--purge-data') {
      flags.purgeData = true;
      passthrough.push(a);
    } else if (a === '--yes' || a === '-y') {
      flags.yes = true;
      passthrough.push(a);
    } else if (a === '--simulate') {
      flags.simulate = true;
    } else if (a === '--copy-only') {
      flags.copyOnly = true;
    } else if (a === '--cancel') {
      flags.cancel = true;
    } else if (a === '--snooze') {
      flags.snooze = true;
    } else if (a === '--cid' && i + 1 < args.length) {
      flags.cid = args[++i];
    } else if (a.startsWith('--cid=')) {
      flags.cid = a.slice('--cid='.length);
    } else if (a === '--home' && i + 1 < args.length) {
      flags.home = args[++i];
    } else if (a.startsWith('--home=')) {
      flags.home = a.slice('--home='.length);
    } else if (a === '--gemini-dir' && i + 1 < args.length) {
      flags.geminiDir = args[++i];
    } else if (a.startsWith('--gemini-dir=')) {
      flags.geminiDir = a.slice('--gemini-dir='.length);
    } else if (a === '--node-bin' && i + 1 < args.length) {
      flags.nodeBin = args[++i];
    } else if (a.startsWith('--node-bin=')) {
      flags.nodeBin = a.slice('--node-bin='.length);
    } else if (a === '--platform' && i + 1 < args.length) {
      flags.platform = args[++i];
    } else if (a.startsWith('--platform=')) {
      flags.platform = a.slice('--platform='.length);
    } else {
      passthrough.push(a);
    }
  }

  return { subcommand, flags, passthrough };
}

function normalizeComparablePath(p) {
  if (typeof p !== 'string' || !p.trim()) return '';
  const resolved = path.resolve(p.trim()).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isIsolatedHomeDir(homeDir) {
  if (typeof homeDir !== 'string' || !homeDir.trim()) return false;
  const actualHome = os.homedir();
  const normTarget = normalizeComparablePath(homeDir);
  const normActual = normalizeComparablePath(actualHome);
  return Boolean(normActual && normTarget && normTarget !== normActual);
}

function isAntigravityElectronBinary(binPath) {
  if (typeof binPath !== 'string' || !binPath.trim()) return false;
  return /(?:^|[\\/])antigravity(?:\s*-\s*insiders)?\.exe$/i.test(binPath.trim());
}

function escapeCmdPercent(val) {
  return String(val || '').replace(/%/g, '%%');
}

function resolveDataDir(customHome) {
  if (customHome) {
    return path.join(customHome, '.gemini', 'antigravity', 'auto-handoff');
  }
  return process.env.AGY_HANDOFF_HOME || path.join(os.homedir(), '.gemini', 'antigravity', 'auto-handoff');
}

function resolveGeminiDir(customGeminiDir, customHome) {
  if (customGeminiDir) return customGeminiDir;
  if (customHome) return path.join(customHome, '.gemini', 'antigravity');
  if (process.env.AGY_GEMINI_DIR) return process.env.AGY_GEMINI_DIR;
  return path.join(os.homedir(), '.gemini', 'antigravity');
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

function readBridgeJson(dataDir) {
  const bridgePath = path.join(dataDir, 'bridge.json');
  try {
    const raw = fs.readFileSync(bridgePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.port !== 'number' || !parsed.token) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function httpJsonRequest({ host = '127.0.0.1', port, pathName, method = 'GET', headers = {}, body = null, timeoutMs = 1500 }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host,
        port,
        path: pathName,
        method,
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let data = null;
          try {
            data = text ? JSON.parse(text) : null;
          } catch {
            data = { raw: text };
          }
          resolve({ statusCode: res.statusCode || 0, data });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('HTTP request timeout'));
    });
    req.on('error', reject);
    if (body !== null && body !== undefined) {
      const payload = typeof body === 'string' ? body : JSON.stringify(body);
      req.write(payload);
    }
    req.end();
  });
}

async function checkDaemonAlive(dataDir) {
  const bridge = readBridgeJson(dataDir);
  if (!bridge || !isPidAlive(bridge.pid)) {
    return null;
  }
  try {
    const res = await httpJsonRequest({
      host: bridge.host || '127.0.0.1',
      port: bridge.port,
      pathName: '/api/status',
      method: 'GET',
      headers: {
        'X-Handoff-Token': bridge.token,
        Origin: `http://127.0.0.1:${bridge.port}`,
      },
      timeoutMs: 1200,
    });
    if (res.statusCode >= 200 && res.statusCode < 300 && res.data && res.data.ok) {
      return { bridge, status: res.data };
    }
  } catch {
    // 守护进程未就绪或已假死
  }
  return null;
}

function quoteWin32Arg(arg) {
  const s = String(arg ?? '');
  if (s.length === 0) return '""';
  if (!/[\s"]/.test(s)) return s;
  return `"${s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

function runPowerShellEncodedSync(psScript, { env = process.env, spawnSyncFn = spawnSync, timeoutMs = 8000 } = {}) {
  const encoded = Buffer.from(String(psScript || ''), 'utf16le').toString('base64');
  return spawnSyncFn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    {
      stdio: 'ignore',
      windowsHide: true,
      timeout: timeoutMs,
      env,
    },
  );
}

function canUseDaemonVbs(vbsPath, { dataDir, geminiDir, execPath, isElectronRuntime, flags }) {
  if (flags?.home || flags?.geminiDir) return false;
  if (!vbsPath || !fs.existsSync(vbsPath)) return false;
  try {
    const buf = fs.readFileSync(vbsPath);
    if (buf.length < 4) return false;
    const text = (buf[0] === 0xff && buf[1] === 0xfe ? buf.subarray(2) : buf).toString('utf16le');
    if (!text.includes('sh.Run cmd, 0, False')) return false;
    const lowerText = text.toLowerCase();
    if (!lowerText.includes(String(dataDir).toLowerCase())) return false;
    if (!lowerText.includes(String(__filename).toLowerCase())) return false;
    if (!lowerText.includes(String(execPath).toLowerCase())) return false;
    if (geminiDir && !lowerText.includes(String(geminiDir).toLowerCase())) return false;
    const vbsSetsElectron = text.includes('env("ELECTRON_RUN_AS_NODE") = "1"');
    if (Boolean(isElectronRuntime) !== vbsSetsElectron) return false;
    return true;
  } catch {
    return false;
  }
}

function spawnDetachedWindowsProcess(filePath, args, { env = process.env, spawnSyncFn = spawnSync } = {}) {
  const argListStr = Array.isArray(args) ? args.map(quoteWin32Arg).join(' ') : '';
  const psLines = [
    '$ErrorActionPreference = "Stop";',
    `$fp = '${escapePsSingleQuoted(filePath)}';`,
  ];
  if (argListStr) {
    psLines.push(`$al = '${escapePsSingleQuoted(argListStr)}';`);
    psLines.push('Start-Process -FilePath $fp -ArgumentList $al -WindowStyle Hidden;');
  } else {
    psLines.push('Start-Process -FilePath $fp -WindowStyle Hidden;');
  }
  const res = runPowerShellEncodedSync(psLines.join('\n'), {
    env,
    spawnSyncFn,
    timeoutMs: 8000,
  });
  return Boolean(res && !res.error && res.status === 0);
}

async function ensureDaemonRunning({ dataDir, geminiDir, flags }) {
  const existing = await checkDaemonAlive(dataDir);
  if (existing) {
    return existing.bridge;
  }

  fs.mkdirSync(dataDir, { recursive: true });
  const daemonArgs = [__filename, 'daemon'];
  if (flags.home) daemonArgs.push('--home', flags.home);
  if (flags.geminiDir) daemonArgs.push('--gemini-dir', flags.geminiDir);

  const isElectronRuntime = Boolean(
    process.versions?.electron ||
      process.env.ELECTRON_RUN_AS_NODE === '1' ||
      isAntigravityElectronBinary(process.execPath),
  );
  const baseEnv = isElectronRuntime
    ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    : cleanChildEnv(process.env, { platform: process.platform });
  const env = {
    ...baseEnv,
    AGY_HANDOFF_HOME: dataDir,
    AGY_GEMINI_DIR: geminiDir,
  };

  let launchedViaWinDetached = false;
  if (process.platform === 'win32') {
    // On Windows, Node's spawn(..., { detached: true, stdio: 'ignore' }) sets bInheritHandles=TRUE,
    // leaking parent PowerShell stdout/stderr pipe handles to the long-lived daemon and causing
    // `powershell.exe ... | Out-Host` / `2>&1 | Out-String` to hang forever waiting for EOF.
    // Launching via wscript.exe (WScript.Shell.Run) or Start-Process (ShellExecuteEx) avoids handle inheritance.
    const daemonVbsPath = path.join(dataDir, 'AntigravityAutoHandoffDaemon.vbs');
    if (canUseDaemonVbs(daemonVbsPath, { dataDir, geminiDir, execPath: process.execPath, isElectronRuntime, flags })) {
      const wRes = spawnSync('wscript.exe', ['//B', '//Nologo', daemonVbsPath], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 5000,
        env: cleanChildEnv(env, { platform: 'win32' }),
      });
      launchedViaWinDetached = Boolean(wRes && !wRes.error && wRes.status === 0);
    }
    if (!launchedViaWinDetached) {
      const tmpVbsPath = path.join(dataDir, `.launch-daemon-${process.pid}-${Date.now()}.vbs`);
      try {
        const extraArgs = [];
        if (flags.home) extraArgs.push('--home', flags.home);
        if (flags.geminiDir) extraArgs.push('--gemini-dir', flags.geminiDir);
        const vbsContent = buildWindowsVbsContent({
          mode: 'daemon',
          nodeBin: process.execPath,
          cliEntryPath: __filename,
          dataDir,
          geminiDir,
          useElectronRunAsNode: isElectronRuntime,
          extraArgs,
        });
        writeUtf16LeBom(tmpVbsPath, vbsContent);
        const wRes = spawnSync('wscript.exe', ['//B', '//Nologo', tmpVbsPath], {
          stdio: 'ignore',
          windowsHide: true,
          timeout: 5000,
          env: cleanChildEnv(env, { platform: 'win32' }),
        });
        launchedViaWinDetached = Boolean(wRes && !wRes.error && wRes.status === 0);
      } catch {
        launchedViaWinDetached = false;
      } finally {
        try {
          fs.rmSync(tmpVbsPath, { force: true });
        } catch {
          // 忽略临时 VBS 清理异常
        }
      }
    }
    if (!launchedViaWinDetached) {
      launchedViaWinDetached = spawnDetachedWindowsProcess(process.execPath, daemonArgs, { env });
    }
  }

  if (!launchedViaWinDetached) {
    const child = spawn(process.execPath, daemonArgs, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env,
    });
    child.on('error', () => {});
    child.unref();
  }

  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 150));
    const alive = await checkDaemonAlive(dataDir);
    if (alive) {
      return alive.bridge;
    }
  }

  throw new Error('自动拉起守护进程超时（10 秒内未生成可用 bridge.json），请运行 agy-handoff doctor 排查。');
}

function isNodeVersionSupported(verText) {
  const ver = String(verText || '').trim().split('.').map((n) => parseInt(n, 10));
  if (ver.length < 2 || Number.isNaN(ver[0]) || Number.isNaN(ver[1])) return false;
  return ver[0] > 22 || (ver[0] === 22 && ver[1] >= 13);
}

function probeNodeCandidate(
  nodePath,
  { useElectronRunAsNode = false, platform = process.platform, env = process.env, spawnSyncFn = spawnSync } = {},
) {
  try {
    const childEnv = useElectronRunAsNode
      ? { ...cleanChildEnv(env, { platform }), ELECTRON_RUN_AS_NODE: '1' }
      : cleanChildEnv(env, { platform });
    const res = spawnSyncFn(nodePath, ['-p', 'process.versions.node'], {
      encoding: 'utf8',
      timeout: 2500,
      windowsHide: true,
      env: childEnv,
    });
    if (!res || res.status !== 0) return false;
    return isNodeVersionSupported(res.stdout);
  } catch {
    return false;
  }
}

function listSubdirBinaries(parentDir, dirPattern, relBinaryParts) {
  const results = [];
  if (!parentDir) return results;
  try {
    const entries = fs.readdirSync(parentDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && (!dirPattern || dirPattern.test(e.name)))
      .map((e) => e.name)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const name of entries) {
      results.push(path.join(parentDir, name, ...relBinaryParts));
    }
  } catch {
    // 目录不存在时跳过
  }
  return results;
}

/**
 * 跨平台探测可用 Node >= 22.13 运行时，兼容 Windows 常见 Node 管理器及 Antigravity Electron-as-Node 兜底。
 * @returns {{ nodeBin: string, useElectronRunAsNode: boolean }}
 */
export function detectNodeRuntime(
  preferredBin,
  {
    platform = process.platform,
    homeDir = os.homedir(),
    env = process.env,
    spawnSyncFn = spawnSync,
    execPath = process.execPath,
  } = {},
) {
  const resolvedEnv = env && typeof env === 'object' ? env : {};
  const isCurrentElectronProcess = Boolean(process.versions?.electron || resolvedEnv.ELECTRON_RUN_AS_NODE === '1');
  const isExecPathElectron = Boolean(
    execPath &&
      (isAntigravityElectronBinary(execPath) ||
        (execPath === process.execPath && isCurrentElectronProcess)),
  );
  const seen = new Set();
  const candidates = [];

  const pushCandidate = (candidatePath, { useElectron = false, requireExistsOnDisk = true } = {}) => {
    const clean = typeof candidatePath === 'string' ? candidatePath.trim() : '';
    if (!clean) return;
    const key = `${clean}|${useElectron ? '1' : '0'}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ path: clean, useElectron, requireExistsOnDisk });
  };

  if (preferredBin) {
    const isElectronPath =
      isAntigravityElectronBinary(preferredBin) || (preferredBin === execPath && isExecPathElectron);
    pushCandidate(preferredBin, { useElectron: isElectronPath, requireExistsOnDisk: spawnSyncFn === spawnSync });
  }
  if (resolvedEnv.AGY_NODE_BIN) {
    const isElectronPath =
      isAntigravityElectronBinary(resolvedEnv.AGY_NODE_BIN) ||
      (resolvedEnv.AGY_NODE_BIN === execPath && isExecPathElectron);
    pushCandidate(resolvedEnv.AGY_NODE_BIN, {
      useElectron: isElectronPath,
      requireExistsOnDisk: spawnSyncFn === spawnSync,
    });
  }
  // 仅当当前进程本身是独立 Node（非 Antigravity Electron）时，才优先于系统 node 探测
  if (execPath && platform === process.platform && !isExecPathElectron) {
    pushCandidate(execPath, {
      useElectron: false,
      requireExistsOnDisk: true,
    });
  }

  if (platform === 'win32') {
    if (process.platform === 'win32' || spawnSyncFn !== spawnSync) {
      try {
        const whereRes = spawnSyncFn('where.exe', ['node'], {
          encoding: 'utf8',
          timeout: 2000,
          windowsHide: true,
          env: cleanChildEnv(resolvedEnv, { platform: 'win32' }),
        });
        if (whereRes && whereRes.status === 0 && whereRes.stdout) {
          for (const line of String(whereRes.stdout).split(/\r?\n/)) {
            const p = line.trim();
            if (p) pushCandidate(p, { useElectron: false, requireExistsOnDisk: spawnSyncFn === spawnSync });
          }
        }
      } catch {
        // where.exe 不可用时继续探测常规目录
      }
    }

    const winHome = isIsolatedHomeDir(homeDir) ? homeDir : resolvedEnv.USERPROFILE || homeDir || os.homedir();
    const programFiles = resolvedEnv.ProgramFiles || resolvedEnv.PROGRAMFILES || '';
    const localAppData = resolvedEnv.LOCALAPPDATA || path.join(winHome, 'AppData', 'Local');
    const appData = resolvedEnv.APPDATA || path.join(winHome, 'AppData', 'Roaming');

    if (programFiles) {
      pushCandidate(path.join(programFiles, 'nodejs', 'node.exe'));
    }
    pushCandidate(path.join(localAppData, 'Programs', 'nodejs', 'node.exe'));

    for (const p of listSubdirBinaries(path.join(localAppData, 'AntigravityTools'), /^node-/i, ['node.exe'])) {
      pushCandidate(p);
    }
    if (resolvedEnv.NVM_SYMLINK) {
      pushCandidate(path.join(resolvedEnv.NVM_SYMLINK, 'node.exe'));
    }
    for (const p of listSubdirBinaries(path.join(appData, 'nvm'), /^v/i, ['node.exe'])) {
      pushCandidate(p);
    }
    for (const p of listSubdirBinaries(path.join(localAppData, 'fnm_multishells'), null, ['node.exe'])) {
      pushCandidate(p);
    }
    pushCandidate(path.join(winHome, '.volta', 'bin', 'node.exe'));
    for (const p of listSubdirBinaries(path.join(winHome, 'scoop', 'apps'), /^nodejs/i, ['current', 'node.exe'])) {
      pushCandidate(p);
    }

    // 兜底：复用 Antigravity (Stable / Insiders) 自带 Electron 二进制（配合 ELECTRON_RUN_AS_NODE=1）
    pushCandidate(path.join(localAppData, 'Programs', 'antigravity', 'Antigravity.exe'), { useElectron: true });
    if (programFiles) {
      pushCandidate(path.join(programFiles, 'Antigravity', 'Antigravity.exe'), { useElectron: true });
    }
    pushCandidate(
      path.join(localAppData, 'Programs', 'Antigravity - Insiders', 'Antigravity - Insiders.exe'),
      { useElectron: true },
    );
    if (programFiles) {
      pushCandidate(path.join(programFiles, 'Antigravity - Insiders', 'Antigravity - Insiders.exe'), {
        useElectron: true,
      });
    }
    if (execPath && platform === process.platform && isExecPathElectron) {
      pushCandidate(execPath, { useElectron: true, requireExistsOnDisk: true });
    }
  } else {
    const nvmDir = path.join(homeDir, '.nvm', 'versions', 'node');
    for (const p of listSubdirBinaries(nvmDir, null, ['bin', 'node'])) {
      pushCandidate(p);
    }
    pushCandidate(path.join(homeDir, '.local', 'bin', 'node'));
    pushCandidate('/usr/local/bin/node');
    pushCandidate('/usr/bin/node');
    if (execPath && platform === process.platform && isExecPathElectron) {
      pushCandidate(execPath, { useElectron: true, requireExistsOnDisk: true });
    }
  }

  for (const cand of candidates) {
    if (cand.requireExistsOnDisk && !fs.existsSync(cand.path)) continue;
    if (probeNodeCandidate(cand.path, { useElectronRunAsNode: cand.useElectron, platform, env: resolvedEnv, spawnSyncFn })) {
      return { nodeBin: cand.path, useElectronRunAsNode: cand.useElectron };
    }
  }

  if (execPath && fs.existsSync(execPath)) {
    return {
      nodeBin: execPath,
      useElectronRunAsNode: isExecPathElectron,
    };
  }
  return { nodeBin: 'node', useElectronRunAsNode: false };
}

function detectNodeBinary(preferredBin) {
  return detectNodeRuntime(preferredBin).nodeBin;
}

/**
 * 向 JSONC 格式的 argv.json 安全注入 "remote-debugging-port": 9222（保留全部原有注释）。
 * @param {string} rawText
 * @param {number} [port=9222]
 * @returns {{ content: string, changed: boolean, port: number }}
 */
export function patchJsoncRemoteDebuggingPort(rawText, port = 9222) {
  const src = typeof rawText === 'string' ? rawText.replace(/^\uFEFF/, '') : '';
  const eol = src.includes('\r\n') ? '\r\n' : '\n';

  if (!src.trim()) {
    return {
      content: `{${eol}  "remote-debugging-port": ${port}${eol}}${eol}`,
      changed: true,
      port,
    };
  }

  try {
    const stripped = stripJsoncComments(src).trim();
    if (stripped) {
      const parsed = JSON.parse(stripped);
      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        Object.prototype.hasOwnProperty.call(parsed, 'remote-debugging-port') &&
        parsed['remote-debugging-port'] !== undefined &&
        parsed['remote-debugging-port'] !== null
      ) {
        return {
          content: rawText,
          changed: false,
          port: Number(parsed['remote-debugging-port']) || port,
        };
      }
    }
  } catch {
    // 继续尝试基于词法定位顶层闭合大括号
  }

  // 词法扫描找到顶层 { ... } 的起止位置及最后一个有效 token（排除字符串和注释）
  let depth = 0;
  let inString = false;
  let escaped = false;
  let closeBraceIdx = -1;
  let lastTokenIdx = -1;
  let lastTokenChar = '';

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    const next = i + 1 < src.length ? src[i + 1] : '';

    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') {
        inString = false;
        if (depth === 1) {
          lastTokenIdx = i;
          lastTokenChar = '"';
        }
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 1;
      while (i + 1 < src.length && src[i + 1] !== '\n' && src[i + 1] !== '\r') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === '{') {
      depth += 1;
      if (depth === 1) {
        lastTokenIdx = i;
        lastTokenChar = '{';
      }
      continue;
    }

    if (ch === '}') {
      if (depth === 1) {
        closeBraceIdx = i;
        break;
      }
      depth = Math.max(0, depth - 1);
      if (depth === 1) {
        lastTokenIdx = i;
        lastTokenChar = '}';
      }
      continue;
    }

    if (!/\s/.test(ch) && depth === 1) {
      lastTokenIdx = i;
      lastTokenChar = ch;
    }
  }

  if (closeBraceIdx === -1) {
    const base = src.trimEnd();
    return {
      content: `${base}${base ? eol : ''}{${eol}  "remote-debugging-port": ${port}${eol}}${eol}`,
      changed: true,
      port,
    };
  }

  const needsComma = lastTokenIdx !== -1 && lastTokenChar !== '{' && lastTokenChar !== ',';
  let result;
  if (needsComma) {
    const prefixWithComma = `${src.slice(0, lastTokenIdx + 1)},${src.slice(lastTokenIdx + 1, closeBraceIdx)}`;
    const lineStartIdx = prefixWithComma.lastIndexOf('\n') + 1;
    const beforeBraceOnLine = prefixWithComma.slice(lineStartIdx);
    const insertPrefix = beforeBraceOnLine.trim().length > 0 ? eol : '';
    const trimmedPrefix = prefixWithComma.replace(/[ \t]+$/, '');
    const needsLeadingEol = !trimmedPrefix.endsWith('\n') && !trimmedPrefix.endsWith('\r');
    result = `${trimmedPrefix}${needsLeadingEol ? eol : ''}  "remote-debugging-port": ${port}${eol}${insertPrefix}${src.slice(closeBraceIdx)}`;
  } else {
    const beforeBrace = src.slice(0, closeBraceIdx).replace(/[ \t]+$/, '');
    const needsLeadingEol = !beforeBrace.endsWith('\n') && !beforeBrace.endsWith('\r');
    result = `${beforeBrace}${needsLeadingEol ? eol : ''}  "remote-debugging-port": ${port}${eol}${src.slice(closeBraceIdx)}`;
  }

  return { content: result, changed: true, port };
}

function escapeVbsString(val) {
  return String(val || '').replace(/"/g, '""');
}

function escapePsSingleQuoted(val) {
  return String(val || '').replace(/'/g, "''");
}

/**
 * 生成 Windows 无黑框后台启动 VBScript 内容（调用时需以 UTF-16LE + BOM 写入）。
 * @param {{ mode?: 'daemon'|'open-panel', nodeBin: string, cliEntryPath: string, dataDir: string, useElectronRunAsNode?: boolean }} options
 */
export function buildWindowsVbsContent({
  mode = 'daemon',
  nodeBin,
  cliEntryPath = __filename,
  dataDir,
  geminiDir = '',
  useElectronRunAsNode = false,
  extraArgs = [],
} = {}) {
  const subcmd = mode === 'open-panel' || mode === 'panel' ? 'open-panel' : 'daemon';
  const lines = [
    'Option Explicit',
    'Dim sh, env, cmd',
    'Set sh = CreateObject("WScript.Shell")',
    'Set env = sh.Environment("PROCESS")',
    `env("AGY_HANDOFF_HOME") = "${escapeVbsString(dataDir)}"`,
  ];
  if (geminiDir) {
    lines.push(`env("AGY_GEMINI_DIR") = "${escapeVbsString(geminiDir)}"`);
  }
  if (useElectronRunAsNode) {
    lines.push('env("ELECTRON_RUN_AS_NODE") = "1"');
  } else {
    lines.push('On Error Resume Next');
    lines.push('env.Remove "ELECTRON_RUN_AS_NODE"');
    lines.push('On Error GoTo 0');
  }
  const extraParts = Array.isArray(extraArgs) ? extraArgs.map(quoteWin32Arg) : [];
  const fullCmd = [`"${nodeBin}"`, `"${cliEntryPath}"`, subcmd, ...extraParts].join(' ');
  lines.push(`cmd = "${escapeVbsString(fullCmd)}"`);
  lines.push('sh.Run cmd, 0, False');
  lines.push('');
  return lines.join('\r\n');
}

function writeUtf16LeBom(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const buf = Buffer.from(`\uFEFF${content}`, 'utf16le');
  fs.writeFileSync(filePath, buf);
}

function runWindowsPowerShell(psScript, { env = process.env, spawnSyncFn = spawnSync, timeoutMs = 10000 } = {}) {
  if (process.platform !== 'win32' && spawnSyncFn === spawnSync) {
    return { skipped: true, status: 0, stdout: '', stderr: '' };
  }
  const utf8Preamble = 'try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {};';
  const wrappedScript = psScript.includes('[Console]::OutputEncoding')
    ? psScript
    : `${utf8Preamble}\n${psScript}`;
  const useEncoded = spawnSyncFn === spawnSync;
  const psArgs = useEncoded
    ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(wrappedScript, 'utf16le').toString('base64')]
    : ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', wrappedScript];
  const res = spawnSyncFn(
    'powershell.exe',
    psArgs,
    {
      encoding: 'utf8',
      timeout: timeoutMs,
      windowsHide: true,
      env: cleanChildEnv(env, { platform: 'win32' }),
    },
  );
  return {
    skipped: false,
    status: res ? res.status : 1,
    stdout: (res && res.stdout) || '',
    stderr: (res && res.stderr) || '',
  };
}

/**
 * 只读检查当前是否已有未携带 --remote-debugging-port 的 Antigravity 主桌面进程正在运行。
 */
export function inspectRunningAntigravityWithoutCdp({
  platform = process.platform,
  isIsolated = false,
  env = process.env,
  spawnSyncFn = spawnSync,
} = {}) {
  if (platform !== 'win32') {
    return { checked: false, runningWithoutCdp: [], runningWithCdp: [] };
  }
  if (isIsolated && spawnSyncFn === spawnSync) {
    return { checked: false, runningWithoutCdp: [], runningWithCdp: [] };
  }
  const psScript = [
    '$ErrorActionPreference = "SilentlyContinue";',
    'try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {};',
    '$procs = @();',
    'if (Get-Command Get-CimInstance -ErrorAction SilentlyContinue) {',
    '  $procs = @(Get-CimInstance Win32_Process -Filter "Name = \'Antigravity.exe\' OR Name = \'Antigravity - Insiders.exe\'" -ErrorAction SilentlyContinue);',
    '} elseif (Get-Command Get-WmiObject -ErrorAction SilentlyContinue) {',
    '  $procs = @(Get-WmiObject Win32_Process -Filter "Name = \'Antigravity.exe\' OR Name = \'Antigravity - Insiders.exe\'" -ErrorAction SilentlyContinue);',
    '}',
    '$withoutCdp = @();',
    '$withCdp = @();',
    'foreach ($p in $procs) {',
    '  $cmd = [string]$p.CommandLine;',
    '  if ([string]::IsNullOrWhiteSpace($cmd)) { continue }',
    '  if ($cmd -match "(?i)(--type=|--import=|agy-handoff|\\.(m?js|cjs)\\b|(^|\\s)(--test|--check|-p|-e)(\\s|$))") { continue }',
    '  $entry = [PSCustomObject]@{ pid = [int]$p.ProcessId; name = [string]$p.Name; commandLine = $cmd };',
    '  if ($cmd -match "(?i)(^|\\s)--remote-debugging-port(=|\\s|$)") {',
    '    $withCdp += $entry;',
    '  } else {',
    '    $withoutCdp += $entry;',
    '  }',
    '}',
    '[PSCustomObject]@{ runningWithoutCdp = @($withoutCdp); runningWithCdp = @($withCdp) } | ConvertTo-Json -Depth 4 -Compress;',
  ].join('\n');
  const psOut = runWindowsPowerShell(psScript, { env, spawnSyncFn, timeoutMs: 6000 });
  if (psOut.skipped || psOut.status !== 0 || !psOut.stdout.trim()) {
    return { checked: false, runningWithoutCdp: [], runningWithCdp: [] };
  }
  try {
    const parsed = JSON.parse(psOut.stdout.replace(/^\uFEFF/, '').trim());
    const toList = (v) => (Array.isArray(v) ? v : v ? [v] : []);
    return {
      checked: true,
      runningWithoutCdp: toList(parsed.runningWithoutCdp),
      runningWithCdp: toList(parsed.runningWithCdp),
    };
  } catch {
    return { checked: false, runningWithoutCdp: [], runningWithCdp: [] };
  }
}

/**
 * Windows 零基础一键安装环境：数据目录、插件、CLI 包装器、argv.json、.lnk 补全、VBS、开机自启与快捷方式。
 */
export function installWindowsEnvironment({
  homeDir = os.homedir(),
  dataDir,
  geminiDir,
  preferredNodeBin = '',
  noLnk = false,
  noAutostart = false,
  withDesktopShortcut = false,
  env = process.env,
  spawnSyncFn = spawnSync,
} = {}) {
  const resolvedEnv = env && typeof env === 'object' ? env : process.env;
  const resolvedHome = homeDir || resolvedEnv.USERPROFILE || os.homedir();
  const isIsolated = isIsolatedHomeDir(resolvedHome);
  const resolvedDataDir =
    dataDir ||
    (isIsolated
      ? path.join(resolvedHome, '.gemini', 'antigravity', 'auto-handoff')
      : resolveDataDir(resolvedHome));
  const resolvedGeminiDir = geminiDir || path.join(resolvedHome, '.gemini', 'antigravity');

  const runtime = detectNodeRuntime(preferredNodeBin, {
    platform: 'win32',
    homeDir: resolvedHome,
    env: resolvedEnv,
    spawnSyncFn,
  });

  // 1. 数据目录与默认 config.json
  const handoffsDir = path.join(resolvedDataDir, 'handoffs');
  const locksDir = path.join(resolvedDataDir, 'locks');
  const backupsDir = path.join(resolvedDataDir, 'backups');
  fs.mkdirSync(handoffsDir, { recursive: true });
  fs.mkdirSync(locksDir, { recursive: true });
  fs.mkdirSync(backupsDir, { recursive: true });
  const configPath = path.join(resolvedDataDir, 'config.json');
  if (!fs.existsSync(configPath)) {
    fs.writeFileSync(configPath, JSON.stringify(DEFAULT_CONFIG, null, 2) + '\n', 'utf8');
  }

  // 2. 复制部署原生轻量级插件（无软链，仅 Stop Hook）
  const pluginTargetDir = path.join(resolvedHome, '.gemini', 'config', 'plugins', 'antigravity-auto-handoff');
  try {
    const stat = fs.lstatSync(pluginTargetDir);
    if (stat.isSymbolicLink()) {
      fs.rmSync(pluginTargetDir, { recursive: true, force: true });
    }
  } catch {
    // 不存在则忽略
  }
  fs.mkdirSync(pluginTargetDir, { recursive: true });
  fs.copyFileSync(path.join(PROJECT_ROOT, 'plugin', 'plugin.json'), path.join(pluginTargetDir, 'plugin.json'));
  fs.copyFileSync(path.join(PROJECT_ROOT, 'plugin', 'stop-hook.mjs'), path.join(pluginTargetDir, 'stop-hook.mjs'));

  const stopHookCmdPath = path.join(pluginTargetDir, 'stop-hook.cmd');
  const stopHookCmdLines = [
    '@echo off',
    'setlocal',
    'chcp 65001 >nul 2>&1',
    `set "AGY_HANDOFF_HOME=${escapeCmdPercent(resolvedDataDir)}"`,
  ];
  if (runtime.useElectronRunAsNode) {
    stopHookCmdLines.push('set "ELECTRON_RUN_AS_NODE=1"');
  } else {
    stopHookCmdLines.push('set "ELECTRON_RUN_AS_NODE="');
  }
  stopHookCmdLines.push(`"${escapeCmdPercent(runtime.nodeBin)}" "%~dp0stop-hook.mjs" 2>nul`);
  stopHookCmdLines.push('if errorlevel 1 echo {}');
  stopHookCmdLines.push('exit /b 0');
  fs.writeFileSync(stopHookCmdPath, stopHookCmdLines.join('\r\n') + '\r\n', 'utf8');

  const hooksJsonPath = path.join(pluginTargetDir, 'hooks.json');
  const hooksPayload = {
    'auto-handoff-stop-notifier': {
      Stop: [
        {
          type: 'command',
          command: `cmd.exe /d /s /c ""${stopHookCmdPath}""`,
          timeout: 3,
        },
      ],
    },
  };
  fs.writeFileSync(hooksJsonPath, JSON.stringify(hooksPayload, null, 2) + '\n', 'utf8');

  // 3. CLI 包装脚本 ~/.local/bin/agy-handoff.cmd (CRLF + UTF-8 代码页)
  const localBinDir = path.join(resolvedHome, '.local', 'bin');
  fs.mkdirSync(localBinDir, { recursive: true });
  const cliCmdPath = path.join(localBinDir, 'agy-handoff.cmd');
  const cliCmdLines = [
    '@echo off',
    'setlocal',
    'chcp 65001 >nul 2>&1',
    `if not defined AGY_HANDOFF_HOME set "AGY_HANDOFF_HOME=${escapeCmdPercent(resolvedDataDir)}"`,
    `if not defined AGY_GEMINI_DIR set "AGY_GEMINI_DIR=${escapeCmdPercent(resolvedGeminiDir)}"`,
  ];
  if (runtime.useElectronRunAsNode) {
    cliCmdLines.push('set "ELECTRON_RUN_AS_NODE=1"');
  } else {
    cliCmdLines.push('set "ELECTRON_RUN_AS_NODE="');
  }
  cliCmdLines.push(`"${escapeCmdPercent(runtime.nodeBin)}" "${escapeCmdPercent(__filename)}" %*`);
  cliCmdLines.push('exit /b %errorlevel%');
  fs.writeFileSync(cliCmdPath, cliCmdLines.join('\r\n') + '\r\n', 'utf8');

  // 4. 修补 ~/.antigravity/argv.json (JSONC 保留注释)
  const argvPath = path.join(resolvedHome, '.antigravity', 'argv.json');
  fs.mkdirSync(path.dirname(argvPath), { recursive: true });
  const argvExisted = fs.existsSync(argvPath);
  const argvRaw = argvExisted ? fs.readFileSync(argvPath, 'utf8') : '';
  const argvPatched = patchJsoncRemoteDebuggingPort(argvRaw, 9222);
  if (argvPatched.changed || !argvExisted) {
    if (argvExisted) {
      fs.copyFileSync(argvPath, path.join(backupsDir, 'argv.json.bak'));
    }
    fs.writeFileSync(argvPath, argvPatched.content, 'utf8');
  }

  // 5. 补全 Antigravity .lnk 快捷方式 CDP 参数（含任务栏固定图标，备份至 backups/；隔离模式绝不触碰宿主机壳目录）
  let lnkResult = { skipped: true, patched: [], alreadyEnabled: [], skippedWrappers: [] };
  if (!noLnk) {
    const dirLines = isIsolated
      ? [
          '$dirs = @(',
          `  '${escapePsSingleQuoted(path.join(resolvedHome, 'Desktop'))}',`,
          `  '${escapePsSingleQuoted(path.join(resolvedHome, '桌面'))}',`,
          `  '${escapePsSingleQuoted(path.join(resolvedHome, 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs'))}',`,
          `  '${escapePsSingleQuoted(path.join(resolvedHome, 'AppData', 'Roaming', 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar'))}'`,
          ');',
        ]
      : [
          '$dirs = @(',
          '  [Environment]::GetFolderPath("Desktop"),',
          '  [Environment]::GetFolderPath("CommonDesktopDirectory"),',
          '  [Environment]::GetFolderPath("Programs"),',
          '  [Environment]::GetFolderPath("CommonPrograms")',
          ');',
          'if ($env:USERPROFILE) { $dirs += (Join-Path $env:USERPROFILE "Desktop") }',
          'if ($env:OneDrive) { $dirs += (Join-Path $env:OneDrive "Desktop") }',
          'if ($env:APPDATA) { $dirs += (Join-Path $env:APPDATA "Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar") }',
          '$appDataFolder = [Environment]::GetFolderPath("ApplicationData");',
          'if ($appDataFolder) { $dirs += (Join-Path $appDataFolder "Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar") }',
        ];
    const patchLnkScript = [
      '$ErrorActionPreference = "Stop";',
      'try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {};',
      `$backupDir = '${escapePsSingleQuoted(backupsDir)}';`,
      '$sh = New-Object -ComObject WScript.Shell;',
      ...dirLines,
      '$seen = @{};',
      '$patched = @();',
      '$alreadyEnabled = @();',
      '$skippedWrappers = @();',
      'foreach ($d in ($dirs | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -Unique)) {',
      '  $isPrograms = ($d -match "(?i)Programs");',
      '  $items = if ($isPrograms) { Get-ChildItem -LiteralPath $d -Filter "*.lnk" -Recurse -ErrorAction SilentlyContinue } else { Get-ChildItem -LiteralPath $d -Filter "*.lnk" -ErrorAction SilentlyContinue };',
      '  foreach ($lnk in $items) {',
      '    if ($seen.ContainsKey($lnk.FullName)) { continue }',
      '    $seen[$lnk.FullName] = $true;',
      '    if ($lnk.Name -eq "Antigravity 自动续接助手.lnk") { continue }',
      '    try {',
      '      $sc = $sh.CreateShortcut($lnk.FullName);',
      '      $target = [string]$sc.TargetPath;',
      '      $args = [string]$sc.Arguments;',
      '      $isDirectExe = ($target -match "(?i)(^|[\\\\/])Antigravity( - Insiders)?\\.exe$");',
      '      if ($isDirectExe) {',
      '        if ($args -match "(?i)(^|\\s)--remote-debugging-port(=|\\s|$)") {',
      '          $alreadyEnabled += $lnk.FullName;',
      '        } else {',
      '          $bakName = ($lnk.Name -replace "[^a-zA-Z0-9._-]", "_") + "." + ([Math]::Abs([int64]$lnk.FullName.GetHashCode())) + ".bak";',
      '          Copy-Item -LiteralPath $lnk.FullName -Destination (Join-Path $backupDir $bakName) -Force;',
      '          $sc.Arguments = (($args.Trim()) + " --remote-debugging-port=0").Trim();',
      '          $sc.Save();',
      '          $patched += $lnk.FullName;',
      '        }',
      '      } elseif (($lnk.Name -match "(?i)^Antigravity") -and ($lnk.Name -notmatch "(?i)自动续接助手|auto[- ]?handoff")) {',
      '        $skippedWrappers += [PSCustomObject]@{ path = $lnk.FullName; target = $target; arguments = $args };',
      '      }',
      '    } catch {}',
      '  }',
      '}',
      '[PSCustomObject]@{ patched = @($patched); alreadyEnabled = @($alreadyEnabled); skippedWrappers = @($skippedWrappers) } | ConvertTo-Json -Depth 4 -Compress;',
    ].join('\n');
    const psOut = runWindowsPowerShell(patchLnkScript, { env: resolvedEnv, spawnSyncFn, timeoutMs: 12000 });
    if (!psOut.skipped && psOut.status === 0 && psOut.stdout.trim()) {
      try {
        const parsed = JSON.parse(psOut.stdout.replace(/^\uFEFF/, '').trim());
        const normList = (v) => (Array.isArray(v) ? v : v ? [v] : []);
        lnkResult = {
          skipped: false,
          patched: normList(parsed.patched),
          alreadyEnabled: normList(parsed.alreadyEnabled),
          skippedWrappers: normList(parsed.skippedWrappers),
        };
      } catch {
        lnkResult = { skipped: false, patched: [], alreadyEnabled: [], skippedWrappers: [] };
      }
    } else if (!psOut.skipped) {
      lnkResult = {
        skipped: false,
        patched: [],
        alreadyEnabled: [],
        skippedWrappers: [],
        error: psOut.stderr.trim() || 'powershell failed',
      };
    }
  }

  // 6. 写入 UTF-16LE BOM 静默启动 VBS
  const daemonVbsPath = path.join(resolvedDataDir, 'AntigravityAutoHandoffDaemon.vbs');
  const panelVbsPath = path.join(resolvedDataDir, 'AntigravityAutoHandoffPanel.vbs');
  const daemonVbsContent = buildWindowsVbsContent({
    mode: 'daemon',
    nodeBin: runtime.nodeBin,
    cliEntryPath: __filename,
    dataDir: resolvedDataDir,
    geminiDir: resolvedGeminiDir,
    useElectronRunAsNode: runtime.useElectronRunAsNode,
  });
  const panelVbsContent = buildWindowsVbsContent({
    mode: 'open-panel',
    nodeBin: runtime.nodeBin,
    cliEntryPath: __filename,
    dataDir: resolvedDataDir,
    geminiDir: resolvedGeminiDir,
    useElectronRunAsNode: runtime.useElectronRunAsNode,
  });
  writeUtf16LeBom(daemonVbsPath, daemonVbsContent);
  writeUtf16LeBom(panelVbsPath, panelVbsContent);

  // 7. 注册开机自启 (schtasks -> HKCU Run -> Startup VBS) 与开始菜单（及可选桌面）快捷方式
  let autostartMethod = 'skipped';
  let desktopShortcutPath = null;
  let startMenuShortcutPath = null;
  if (!withDesktopShortcut) {
    fs.rmSync(path.join(resolvedHome, 'Desktop', 'Antigravity 自动续接助手.lnk'), { force: true });
    fs.rmSync(path.join(resolvedHome, '桌面', 'Antigravity 自动续接助手.lnk'), { force: true });
    if (!isIsolated && (process.platform === 'win32' || spawnSyncFn !== spawnSync)) {
      runWindowsPowerShell(
        [
          'foreach ($d in @([Environment]::GetFolderPath("Desktop"), [Environment]::GetFolderPath("CommonDesktopDirectory"), (if ($env:USERPROFILE) { Join-Path $env:USERPROFILE "Desktop" }), (if ($env:OneDrive) { Join-Path $env:OneDrive "Desktop" }))) {',
          '  if ($d) {',
          '    $f = Join-Path $d "Antigravity 自动续接助手.lnk";',
          '    if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }',
          '  }',
          '}',
        ].join('\n'),
        { env: resolvedEnv, spawnSyncFn, timeoutMs: 5000 },
      );
    }
  }
  if (!noAutostart) {
    const canExecWinTools = process.platform === 'win32' || spawnSyncFn !== spawnSync;
    if (canExecWinTools) {
      const appDataDir = isIsolated
        ? path.join(resolvedHome, 'AppData', 'Roaming')
        : resolvedEnv.APPDATA || path.join(resolvedHome, 'AppData', 'Roaming');
      const allowHostGlobalAutostart = !isIsolated || spawnSyncFn !== spawnSync;
      const trCmd = `wscript.exe "${daemonVbsPath}"`;

      let registeredGlobal = false;
      if (allowHostGlobalAutostart) {
        const schRes = spawnSyncFn(
          'schtasks.exe',
          ['/Create', '/TN', 'AntigravityAutoHandoffDaemon', '/TR', trCmd, '/SC', 'ONLOGON', '/F'],
          {
            encoding: 'utf8',
            timeout: 8000,
            windowsHide: true,
            env: cleanChildEnv(resolvedEnv, { platform: 'win32' }),
          },
        );
        if (schRes && schRes.status === 0) {
          autostartMethod = 'schtasks';
          registeredGlobal = true;
        } else {
          const regRes = spawnSyncFn(
            'reg.exe',
            [
              'add',
              'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
              '/v',
              'AntigravityAutoHandoffDaemon',
              '/t',
              'REG_SZ',
              '/d',
              trCmd,
              '/f',
            ],
            {
              encoding: 'utf8',
              timeout: 5000,
              windowsHide: true,
              env: cleanChildEnv(resolvedEnv, { platform: 'win32' }),
            },
          );
          if (regRes && regRes.status === 0) {
            autostartMethod = 'registry';
            registeredGlobal = true;
          }
        }
      }
      if (!registeredGlobal) {
        const startupVbs = path.join(
          appDataDir,
          'Microsoft',
          'Windows',
          'Start Menu',
          'Programs',
          'Startup',
          'AntigravityAutoHandoffDaemon.vbs',
        );
        writeUtf16LeBom(startupVbs, daemonVbsContent);
        autostartMethod = 'startup';
      }

      const shortcutDirLines = isIsolated
        ? [
            `$desktopDir = '${escapePsSingleQuoted(path.join(resolvedHome, 'Desktop'))}';`,
            `$programsDir = '${escapePsSingleQuoted(path.join(appDataDir, 'Microsoft', 'Windows', 'Start Menu', 'Programs'))}';`,
          ]
        : [
            '$desktopDir = [Environment]::GetFolderPath("Desktop");',
            '$programsDir = [Environment]::GetFolderPath("Programs");',
          ];
      const mkShortcutScript = [
        '$ErrorActionPreference = "Stop";',
        'try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {};',
        '$sh = New-Object -ComObject WScript.Shell;',
        ...shortcutDirLines,
        '$targets = @();',
        ...(withDesktopShortcut
          ? ['if ($desktopDir) { $targets += (Join-Path $desktopDir "Antigravity 自动续接助手.lnk") }']
          : []),
        'if ($programsDir) { $targets += (Join-Path $programsDir "Antigravity 自动续接助手.lnk") }',
        'foreach ($t in $targets) {',
        '  $parent = Split-Path -Parent $t;',
        '  if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }',
        '  $sc = $sh.CreateShortcut($t);',
        '  $sc.TargetPath = "wscript.exe";',
        `  $sc.Arguments = '"${escapePsSingleQuoted(panelVbsPath)}"';`,
        `  $sc.WorkingDirectory = '${escapePsSingleQuoted(resolvedDataDir)}';`,
        '  $sc.Description = "一键打开 Antigravity 自动续接助手中文控制面板与环境体检";',
        '  $sc.IconLocation = "shell32.dll,21";',
        '  $sc.Save();',
        '}',
        `[PSCustomObject]@{ desktop = ${withDesktopShortcut ? 'if ($desktopDir) { Join-Path $desktopDir "Antigravity 自动续接助手.lnk" } else { $null }' : '$null'}; startMenu = if ($programsDir) { Join-Path $programsDir "Antigravity 自动续接助手.lnk" } else { $null } } | ConvertTo-Json -Compress;`,
      ].join('\n');
      const scOut = runWindowsPowerShell(mkShortcutScript, { env: resolvedEnv, spawnSyncFn, timeoutMs: 8000 });
      if (!scOut.skipped && scOut.status === 0 && scOut.stdout.trim()) {
        try {
          const parsed = JSON.parse(scOut.stdout.replace(/^\uFEFF/, '').trim());
          desktopShortcutPath = withDesktopShortcut ? parsed.desktop || null : null;
          startMenuShortcutPath = parsed.startMenu || null;
        } catch {
          // 忽略解析异常
        }
      }
    }
  }

  const runningAntigravity = isIsolated
    ? { checked: false, runningWithoutCdp: [], runningWithCdp: [] }
    : inspectRunningAntigravityWithoutCdp({
        platform: 'win32',
        isIsolated: false,
        env: resolvedEnv,
        spawnSyncFn,
      });

  return {
    ok: true,
    platform: 'win32',
    nodeBin: runtime.nodeBin,
    useElectronRunAsNode: runtime.useElectronRunAsNode,
    dataDir: resolvedDataDir,
    geminiDir: resolvedGeminiDir,
    pluginTargetDir,
    stopHookCmdPath,
    hooksJsonPath,
    cliCmdPath,
    argvPath,
    argvChanged: argvPatched.changed,
    lnkResult,
    runningAntigravity,
    daemonVbsPath,
    panelVbsPath,
    autostartMethod,
    desktopShortcutPath,
    startMenuShortcutPath,
  };
}

/**
 * Windows 干净卸载：停止自身守护进程、移除自启与快捷方式/插件/CLI 包装器，绝不触碰 Antigravity 或其他插件。
 */
export function uninstallWindowsEnvironment({
  homeDir = os.homedir(),
  dataDir,
  purgeData = false,
  noAutostart = false,
  env = process.env,
  spawnSyncFn = spawnSync,
} = {}) {
  const resolvedEnv = env && typeof env === 'object' ? env : process.env;
  const resolvedHome = homeDir || resolvedEnv.USERPROFILE || os.homedir();
  const isIsolated = isIsolatedHomeDir(resolvedHome);
  const resolvedDataDir =
    dataDir ||
    (isIsolated
      ? path.join(resolvedHome, '.gemini', 'antigravity', 'auto-handoff')
      : resolveDataDir(resolvedHome));

  // 1. 仅核实并停止自身 agy-handoff daemon 进程（核验 daemon.pid / bridge.json）
  let stoppedPid = null;
  const candidatePids = [];
  const pidPath = path.join(resolvedDataDir, 'daemon.pid');
  if (fs.existsSync(pidPath)) {
    const pid = Number.parseInt(fs.readFileSync(pidPath, 'utf8').trim(), 10);
    if (Number.isInteger(pid) && pid > 0) candidatePids.push(pid);
  }
  const bridgeObj = readBridgeJson(resolvedDataDir);
  if (bridgeObj && Number.isInteger(bridgeObj.pid) && bridgeObj.pid > 0 && !candidatePids.includes(bridgeObj.pid)) {
    candidatePids.push(bridgeObj.pid);
  }
  for (const pid of candidatePids) {
    if (pid === process.pid || !isPidAlive(pid)) continue;
    let verifiedOwnDaemon = false;
    if (process.platform === 'win32' || spawnSyncFn !== spawnSync) {
      const psCheck = runWindowsPowerShell(
        `$p = Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}" -ErrorAction SilentlyContinue; if ($p -and $p.CommandLine -match "agy-handoff" -and $p.CommandLine -notmatch "--type=") { Write-Output "MATCH" }`,
        { env: resolvedEnv, spawnSyncFn, timeoutMs: 4000 },
      );
      if (!psCheck.skipped && psCheck.stdout.includes('MATCH')) {
        verifiedOwnDaemon = true;
        spawnSyncFn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
          encoding: 'utf8',
          timeout: 4000,
          windowsHide: true,
          env: cleanChildEnv(resolvedEnv, { platform: 'win32' }),
        });
        stoppedPid = pid;
      }
    } else {
      try {
        const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
        if (cmdline.includes('agy-handoff')) {
          verifiedOwnDaemon = true;
          process.kill(pid, 'SIGTERM');
          stoppedPid = pid;
        }
      } catch {
        // 非同平台或无权限读取
      }
    }
    if (!verifiedOwnDaemon && stoppedPid === pid) {
      stoppedPid = null;
    }
  }

  // 2. 移除开机自启项（schtasks / HKCU Run / Startup VBS；隔离模式下真实执行绝不触碰宿主机全局注册）
  const allowHostGlobalAutostart = !isIsolated || spawnSyncFn !== spawnSync;
  if (!noAutostart && allowHostGlobalAutostart && (process.platform === 'win32' || spawnSyncFn !== spawnSync)) {
    for (const taskName of ['AntigravityAutoHandoffDaemon', 'AntigravityAutoHandoff']) {
      try {
        spawnSyncFn('schtasks.exe', ['/Delete', '/TN', taskName, '/F'], {
          encoding: 'utf8',
          timeout: 4000,
          windowsHide: true,
          env: cleanChildEnv(resolvedEnv, { platform: 'win32' }),
        });
      } catch {}
      try {
        spawnSyncFn(
          'reg.exe',
          ['delete', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', taskName, '/f'],
          {
            encoding: 'utf8',
            timeout: 4000,
            windowsHide: true,
            env: cleanChildEnv(resolvedEnv, { platform: 'win32' }),
          },
        );
      } catch {}
    }
  }

  const appDataDir = isIsolated
    ? path.join(resolvedHome, 'AppData', 'Roaming')
    : resolvedEnv.APPDATA || path.join(resolvedHome, 'AppData', 'Roaming');
  const startupVbs = path.join(
    appDataDir,
    'Microsoft',
    'Windows',
    'Start Menu',
    'Programs',
    'Startup',
    'AntigravityAutoHandoffDaemon.vbs',
  );
  fs.rmSync(startupVbs, { force: true });

  // 3. 移除桌面与开始菜单快捷方式（隔离模式绝不调用宿主机 GetFolderPath）
  const lnkCandidates = [
    path.join(resolvedHome, 'Desktop', 'Antigravity 自动续接助手.lnk'),
    path.join(resolvedHome, '桌面', 'Antigravity 自动续接助手.lnk'),
    path.join(appDataDir, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Antigravity 自动续接助手.lnk'),
    path.join(resolvedHome, 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Antigravity 自动续接助手.lnk'),
  ];
  for (const lnk of lnkCandidates) {
    fs.rmSync(lnk, { force: true });
  }
  if (!isIsolated && (process.platform === 'win32' || spawnSyncFn !== spawnSync)) {
    runWindowsPowerShell(
      [
        'foreach ($d in @([Environment]::GetFolderPath("Desktop"), [Environment]::GetFolderPath("Programs"))) {',
        '  if ($d) {',
        '    $f = Join-Path $d "Antigravity 自动续接助手.lnk";',
        '    if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }',
        '  }',
        '}',
      ].join('\n'),
      { env: resolvedEnv, spawnSyncFn, timeoutMs: 5000 },
    );
  }

  // 4. 移除 CLI 包装器与插件目录
  const cliCmdPath = path.join(resolvedHome, '.local', 'bin', 'agy-handoff.cmd');
  const pluginTargetDir = path.join(resolvedHome, '.gemini', 'config', 'plugins', 'antigravity-auto-handoff');
  fs.rmSync(cliCmdPath, { force: true });
  fs.rmSync(pluginTargetDir, { recursive: true, force: true });

  // 5. 清理或彻底删除数据目录
  if (fs.existsSync(resolvedDataDir)) {
    if (purgeData) {
      fs.rmSync(resolvedDataDir, { recursive: true, force: true });
    } else {
      fs.rmSync(path.join(resolvedDataDir, 'bridge.json'), { force: true });
      fs.rmSync(path.join(resolvedDataDir, 'daemon.pid'), { force: true });
      fs.rmSync(path.join(resolvedDataDir, 'locks'), { recursive: true, force: true });
      fs.rmSync(path.join(resolvedDataDir, 'AntigravityAutoHandoffDaemon.vbs'), { force: true });
      fs.rmSync(path.join(resolvedDataDir, 'AntigravityAutoHandoffPanel.vbs'), { force: true });
    }
  }

  return {
    ok: true,
    platform: 'win32',
    stoppedPid,
    purgedData: Boolean(purgeData),
    dataDir: resolvedDataDir,
    cliCmdPath,
    pluginTargetDir,
  };
}

function detectDesktopDir(homeDir) {
  if (homeDir === os.homedir()) {
    try {
      const res = spawnSync('xdg-user-dir', ['DESKTOP'], { encoding: 'utf8', timeout: 1500 });
      const out = (res.stdout || '').trim();
      if (res.status === 0 && out && out !== homeDir && fs.existsSync(out)) {
        return out;
      }
    } catch {
      // 回落探测
    }
  }
  const zhDesktop = path.join(homeDir, '桌面');
  if (fs.existsSync(zhDesktop)) return zhDesktop;
  const enDesktop = path.join(homeDir, 'Desktop');
  if (fs.existsSync(enDesktop)) return enDesktop;
  return null;
}

function buildDesktopEntryContent(execCmd) {
  return [
    '[Desktop Entry]',
    'Version=1.0',
    'Type=Application',
    'Name=Antigravity 自动续接助手',
    'GenericName=Antigravity Auto Handoff',
    'Comment=一键打开 Antigravity 自动续接助手中文控制面板与环境体检',
    `Exec=${execCmd}`,
    'Icon=applications-system',
    'Terminal=false',
    'Categories=Development;Utility;',
    'StartupNotify=true',
    '',
  ].join('\n');
}

export function installDesktopShortcuts(flags) {
  const targetPlatform = flags.platform || process.platform;
  const withDesktopShortcut = Boolean(flags.withDesktopShortcut);
  if (targetPlatform === 'win32') {
    return installWindowsEnvironment({
      homeDir: flags.home || os.homedir(),
      geminiDir: flags.geminiDir || undefined,
      preferredNodeBin: flags.nodeBin || '',
      noLnk: Boolean(flags.noLnk),
      noAutostart: Boolean(flags.noAutostart || flags.noSystemd),
      withDesktopShortcut,
    });
  }

  const homeDir = flags.home || os.homedir();
  const nodeBin = detectNodeBinary(flags.nodeBin);
  const localBinDir = path.join(homeDir, '.local', 'bin');
  const appsDir = path.join(homeDir, '.local', 'share', 'applications');
  fs.mkdirSync(localBinDir, { recursive: true });
  fs.mkdirSync(appsDir, { recursive: true });

  // 1. 生成 ~/.local/bin/agy-handoff 包装脚本（绝对路径固定 Node >= 22.13，兼容桌面零 PATH 环境）
  const wrapperPath = path.join(localBinDir, 'agy-handoff');
  const wrapperContent = [
    '#!/bin/sh',
    `exec "${nodeBin}" "${__filename}" "$@"`,
    '',
  ].join('\n');
  fs.writeFileSync(wrapperPath, wrapperContent, { mode: 0o755 });
  fs.chmodSync(wrapperPath, 0o755);

  const execLine = `"${wrapperPath}" open-panel`;
  const desktopContent = buildDesktopEntryContent(execLine);

  // 2. 应用程序菜单快捷方式
  const menuDesktopPath = path.join(appsDir, 'antigravity-auto-handoff.desktop');
  fs.writeFileSync(menuDesktopPath, desktopContent, { mode: 0o755 });
  fs.chmodSync(menuDesktopPath, 0o755);

  // 3. 桌面快捷方式（默认不生成桌面图标，并自动清理历史遗留的桌面 .desktop；仅显式传入 --with-desktop-shortcut 时创建）
  let desktopShortcutPath = null;
  const detectedDesktopDir = detectDesktopDir(homeDir);
  if (withDesktopShortcut) {
    if (detectedDesktopDir) {
      desktopShortcutPath = path.join(detectedDesktopDir, 'Antigravity 自动续接助手.desktop');
      fs.writeFileSync(desktopShortcutPath, desktopContent, { mode: 0o755 });
      fs.chmodSync(desktopShortcutPath, 0o755);
      try {
        spawnSync('gio', ['set', desktopShortcutPath, 'metadata::trusted', 'true'], { stdio: 'ignore', timeout: 1500 });
      } catch {
        // 无 gio 可忽略
      }
    }
  } else {
    const legacyDesktopDirs = Array.from(
      new Set([detectedDesktopDir, path.join(homeDir, '桌面'), path.join(homeDir, 'Desktop')].filter(Boolean)),
    );
    for (const dir of legacyDesktopDirs) {
      fs.rmSync(path.join(dir, 'Antigravity 自动续接助手.desktop'), { force: true });
    }
  }

  // 4. 项目根目录快捷方式（隔离测试时跳过以免污染仓库文件）
  const repoDesktopPath = path.join(PROJECT_ROOT, '点我一键启动或设置.desktop');
  const skipRepoDesktop = flags.noRepoDesktop || process.env.AGY_HANDOFF_SKIP_REPO_DESKTOP === '1';
  if (!skipRepoDesktop) {
    fs.writeFileSync(repoDesktopPath, desktopContent, { mode: 0o755 });
    fs.chmodSync(repoDesktopPath, 0o755);
  }

  return {
    nodeBin,
    wrapperPath,
    menuDesktopPath,
    desktopShortcutPath,
    repoDesktopPath: skipRepoDesktop ? null : repoDesktopPath,
  };
}

async function cmdDaemon(dataDir, geminiDir, flags) {
  const { startAutoHandoffDaemon } = await import('../src/daemon/server.mjs');
  const daemon = await startAutoHandoffDaemon({
    dataDir,
    geminiAntigravityDir: geminiDir,
    homeDir: flags.home || undefined,
    runOnce: flags.once,
  });

  const stopDaemon = async () => {
    if (daemon && typeof daemon.stop === 'function') {
      await daemon.stop();
    } else if (daemon && typeof daemon.close === 'function') {
      await daemon.close();
    }
  };

  if (flags.once) {
    await stopDaemon();
    return;
  }

  const shutdown = async () => {
    try {
      await stopDaemon();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

async function cmdOpenPanel(dataDir, geminiDir, flags) {
  const bridge = await ensureDaemonRunning({ dataDir, geminiDir, flags });
  const token = bridge.uiToken || bridge.token;
  const params = new URLSearchParams({ token });
  if (flags.cid) {
    params.set('cid', flags.cid);
  }
  const url = `http://${bridge.host || '127.0.0.1'}:${bridge.port}/?${params.toString()}`;

  const shouldOpen = !flags.noOpen && process.env.AGY_HANDOFF_NO_OPEN !== '1';
  const targetPlatform = flags.platform || process.platform;
  let opened = false;
  if (shouldOpen) {
    try {
      let child = null;
      if (targetPlatform === 'win32') {
        if (process.platform === 'win32') {
          const psOpen = `Start-Process -FilePath '${escapePsSingleQuoted(url)}'`;
          const openRes = runPowerShellEncodedSync(psOpen, {
            env: cleanChildEnv(process.env, { platform: 'win32' }),
            timeoutMs: 5000,
          });
          if (openRes && !openRes.error && openRes.status === 0) {
            opened = true;
          }
        }
        if (!opened) {
          child = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
            env: cleanChildEnv(process.env, { platform: 'win32' }),
          });
        }
      } else if (targetPlatform === 'darwin') {
        child = spawn('open', [url], {
          detached: true,
          stdio: 'ignore',
          env: cleanChildEnv(process.env, { platform: 'darwin' }),
        });
      } else {
        child = spawn('xdg-open', [url], {
          detached: true,
          stdio: 'ignore',
          env: cleanChildEnv(process.env, { platform: 'linux' }),
        });
      }
      if (child) {
        child.on('error', () => {});
        child.unref();
        opened = true;
      }
    } catch {
      opened = false;
    }
  }

  if (flags.json) {
    console.log(JSON.stringify({ ok: true, url, pid: bridge.pid, port: bridge.port, opened }, null, 2));
  } else {
    console.log(`✅ 守护进程在线（PID: ${bridge.pid}，端口: ${bridge.port}）`);
    console.log(`🌐 中文控制台地址: ${url}`);
    if (shouldOpen && !opened) {
      console.log('⚠️ 未能自动拉起浏览器，请手动复制上方地址打开。');
    }
  }
}

async function cmdDoctor(dataDir, geminiDir, flags) {
  const { runDoctorCheck } = await import('../src/daemon/server.mjs');
  const report = await runDoctorCheck({
    dataDir,
    geminiAntigravityDir: geminiDir,
    platform: flags.platform || process.platform,
    homeDir: flags.home || os.homedir(),
  });

  if (flags.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log('🩺 Antigravity 自动续接助手 - 环境体检报告');
  console.log('================================================');
  if (report && report.checks && typeof report.checks === 'object') {
    const labels = {
      node: 'Node.js 运行时',
      languageServer: 'LanguageServer',
      agentapi: 'agentapi 二级兜底',
      cdp: 'CDP 浏览器注入通道',
      desktopEntry: '桌面启动器与代理',
      daemon: '后台守护进程',
    };
    for (const [key, item] of Object.entries(report.checks)) {
      const icon = item && item.ok ? '✅' : '⚠️';
      console.log(`${icon} ${labels[key] || key}: ${item?.detail || JSON.stringify(item)}`);
    }
  } else {
    console.log(JSON.stringify(report, null, 2));
  }
}

async function cmdStatus(dataDir, geminiDir, flags) {
  const alive = await checkDaemonAlive(dataDir);
  if (alive) {
    const query = flags.cid ? `?cid=${encodeURIComponent(flags.cid)}` : '';
    const res = await httpJsonRequest({
      host: alive.bridge.host || '127.0.0.1',
      port: alive.bridge.port,
      pathName: `/api/status${query}`,
      method: 'GET',
      headers: {
        'X-Handoff-Token': alive.bridge.token,
        Origin: `http://127.0.0.1:${alive.bridge.port}`,
      },
      timeoutMs: 2000,
    });
    if (flags.json) {
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }
    const s = res.data?.snapshot;
    const d = res.data?.decision;
    const c = res.data?.config;
    console.log(`🟢 守护进程在线 | PID: ${alive.bridge.pid} | 端口: ${alive.bridge.port}`);
    if (c) {
      console.log(`⚙️  配置: 启用=${c.enabled} | 模式=${c.mode} | 提醒=${c.warnPercent}% | 交接=${c.handoffPercent}% | 倒计时=${c.countdownSec}s`);
    }
    if (s && s.exists) {
      console.log(`📊 会话 ${s.conversationId}: ${s.percent}% (${s.usedTokens}/${s.maxTokens}) | 缓存命中=${s.stepCacheHitPercent}% | 状态=${s.runState} | 阶段=${d?.phase || '-'}`);
    } else {
      console.log('ℹ️  当前未指定活跃会话（可用 --cid <会话ID> 查看指定会话快照）。');
    }
    return;
  }

  const { loadConfig } = await import('../src/core/config.mjs');
  const { discoverLanguageServers } = await import('../src/core/ls-client.mjs');
  const config = loadConfig(flags.home || undefined);
  const servers = discoverLanguageServers(geminiDir);
  let snapshot = null;
  if (flags.cid) {
    const { createContextTracker } = await import('../src/core/context-tracker.mjs');
    const tracker = createContextTracker({ geminiAntigravityDir: geminiDir });
    snapshot = await tracker.getSessionSnapshot(flags.cid, servers[0] || null);
  }

  const offlinePayload = {
    ok: true,
    daemon: { online: false, dataDir },
    config,
    languageServers: servers.map((sv) => ({ pid: sv.pid, httpPort: sv.httpPort, lsVersion: sv.lsVersion })),
    snapshot,
  };

  if (flags.json) {
    console.log(JSON.stringify(offlinePayload, null, 2));
    return;
  }

  console.log('⚪ 守护进程当前未运行（可用 agy-handoff open-panel 一键拉起）');
  console.log(`⚙️  配置: 启用=${config.enabled} | 模式=${config.mode} | 提醒=${config.warnPercent}% | 交接=${config.handoffPercent}%`);
  console.log(`🔌 已发现 LanguageServer 数量: ${servers.length}`);
  if (snapshot && snapshot.exists) {
    console.log(`📊 会话 ${snapshot.conversationId}: ${snapshot.percent}% (${snapshot.usedTokens}/${snapshot.maxTokens})`);
  }
}

async function cmdTrigger(dataDir, geminiDir, flags) {
  const bridge = await ensureDaemonRunning({ dataDir, geminiDir, flags });
  let action = 'triggerNow';
  if (flags.simulate) action = 'simulate';
  else if (flags.copyOnly) action = 'copyBrief';
  else if (flags.cancel) action = 'cancel';
  else if (flags.snooze) action = 'snooze';

  const body = { action };
  if (flags.cid) {
    body.conversationId = flags.cid;
  }

  const res = await httpJsonRequest({
    host: bridge.host || '127.0.0.1',
    port: bridge.port,
    pathName: '/api/action',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Handoff-Token': bridge.token,
      Origin: `http://127.0.0.1:${bridge.port}`,
    },
    body,
    timeoutMs: 15000,
  });

  if (flags.json) {
    console.log(JSON.stringify(res.data, null, 2));
  } else if (res.statusCode >= 200 && res.statusCode < 300 && res.data?.ok) {
    console.log(`✅ 动作 [${action}] 执行成功:`, JSON.stringify(res.data));
  } else {
    console.error(`❌ 动作 [${action}] 执行失败 (HTTP ${res.statusCode}):`, JSON.stringify(res.data));
    process.exitCode = 1;
  }
}

async function cmdInstall(dataDir, geminiDir, flags, passthrough) {
  const targetPlatform = flags.platform || process.platform;
  if (targetPlatform === 'win32') {
    const result = installWindowsEnvironment({
      homeDir: flags.home || os.homedir(),
      dataDir,
      geminiDir,
      preferredNodeBin: flags.nodeBin,
      noLnk: flags.noLnk,
      noAutostart: flags.noAutostart || flags.noSystemd,
      withDesktopShortcut: Boolean(flags.withDesktopShortcut),
    });
    if (flags.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      const autostartLabels = {
        schtasks: 'schtasks（Windows 计划任务 AntigravityAutoHandoffDaemon）',
        registry: 'registry（当前用户 HKCU\\...\\Run；非管理员权限下由计划任务自动回退，属正常现象）',
        startup: 'startup（当前用户启动文件夹 Startup\\AntigravityAutoHandoffDaemon.vbs）',
        skipped: 'skipped（已跳过开机自启注册）',
      };
      console.log('✅ Windows 环境一键安装完成：');
      console.log(`   - 运行时: ${result.nodeBin}${result.useElectronRunAsNode ? ' (ELECTRON_RUN_AS_NODE=1)' : ''}`);
      console.log(`   - 插件目录: ${result.pluginTargetDir}`);
      console.log(`   - CLI 入口: ${result.cliCmdPath}`);
      console.log(`   - argv.json: ${result.argvPath} (${result.argvChanged ? '已写入 CDP 端口' : '已存在配置'})`);
      console.log(`   - 自启方式: ${autostartLabels[result.autostartMethod] || result.autostartMethod}`);
      if (result.lnkResult && !result.lnkResult.skipped) {
        if (result.lnkResult.patched?.length) {
          console.log(`   - 已补全 CDP 参数的快捷方式 (${result.lnkResult.patched.length} 个): ${result.lnkResult.patched.join('; ')}`);
        }
        if (result.lnkResult.alreadyEnabled?.length) {
          console.log(`   - 已就绪 CDP 参数的快捷方式 (${result.lnkResult.alreadyEnabled.length} 个)`);
        }
      }
      if (result.startMenuShortcutPath) {
        console.log(`   - 开始菜单快捷方式: ${result.startMenuShortcutPath}`);
      }
      if (result.desktopShortcutPath) {
        console.log(`   - 桌面快捷方式: ${result.desktopShortcutPath}`);
      }
      const skippedWrappers = Array.isArray(result.lnkResult?.skippedWrappers) ? result.lnkResult.skippedWrappers : [];
      if (skippedWrappers.length > 0) {
        console.log('⚠️ 检测到以下包装型 Antigravity 快捷方式（未自动改写，以保护原有启动脚本）：');
        for (const w of skippedWrappers) {
          const wPath = typeof w === 'string' ? w : w?.path || '';
          const wTarget = typeof w === 'object' && w?.target ? ` -> ${w.target}` : '';
          console.log(`   - ${wPath}${wTarget}`);
        }
        console.log('   说明：Windows 独立版 Antigravity 桌面端不会读取 argv.json，必须由启动快捷方式向 Antigravity.exe 传入 --remote-debugging-port=0 才能启用聊天框胶囊。');
        console.log('   建议：请将该快捷方式改为直接指向 Antigravity.exe 并携带 --remote-debugging-port=0，或在对应启动脚本内补充该参数。');
      }
      const runningWithoutCdp = Array.isArray(result.runningAntigravity?.runningWithoutCdp)
        ? result.runningAntigravity.runningWithoutCdp
        : [];
      if (runningWithoutCdp.length > 0) {
        const pidText = runningWithoutCdp.map((p) => p.pid).filter(Boolean).join(', ');
        console.log(`⚠️ 检测到运行中的 Antigravity 主进程未携带 --remote-debugging-port（PID: ${pidText}）！`);
        console.log('   提示：请彻底退出 Antigravity（包括右下角系统托盘图标），再从已补全参数的快捷方式重新打开，聊天框「🔄 续接」悬浮胶囊才会激活。');
      }
      if (flags.openPanel && process.platform === 'win32') {
        await cmdOpenPanel(dataDir, geminiDir, flags);
      }
    }
    return;
  }

  const installScript = path.join(PROJECT_ROOT, 'scripts', 'install-linux.sh');
  if (!fs.existsSync(installScript)) {
    console.error(`❌ 找不到安装脚本: ${installScript}`);
    process.exit(1);
  }
  const res = spawnSync('bash', [installScript, ...passthrough], {
    stdio: 'inherit',
    env: process.env,
  });
  if ((res.status ?? 1) !== 0) {
    process.exit(res.status ?? 1);
  }
}

function cmdInstallDesktop(flags) {
  const result = installDesktopShortcuts(flags);
  if (flags.json) {
    console.log(JSON.stringify({ ok: true, ...result }, null, 2));
    return;
  }
  if ((flags.platform || process.platform) === 'win32') {
    console.log('✅ Windows 快捷方式与环境配置完成：');
    console.log(`   - Node 路径: ${result.nodeBin}`);
    console.log(`   - CLI 入口: ${result.cliCmdPath}`);
    if (result.desktopShortcutPath) console.log(`   - 桌面快捷方式: ${result.desktopShortcutPath}`);
    if (result.startMenuShortcutPath) console.log(`   - 开始菜单: ${result.startMenuShortcutPath}`);
    return;
  }
  console.log('✅ 快捷方式与 CLI 入口安装完成：');
  console.log(`   - Node 绝对路径: ${result.nodeBin}`);
  console.log(`   - CLI 入口: ${result.wrapperPath}`);
  console.log(`   - 应用菜单: ${result.menuDesktopPath}`);
  if (result.desktopShortcutPath) {
    console.log(`   - 桌面快捷方式: ${result.desktopShortcutPath}`);
  }
  if (result.repoDesktopPath) {
    console.log(`   - 项目一键入口: ${result.repoDesktopPath}`);
  }
}

function cmdUninstall(passthrough, flags = {}, dataDir = undefined) {
  const targetPlatform = flags.platform || process.platform;
  if (targetPlatform === 'win32') {
    const result = uninstallWindowsEnvironment({
      homeDir: flags.home || os.homedir(),
      dataDir,
      purgeData: Boolean(flags.purgeData),
      noAutostart: Boolean(flags.noAutostart || flags.noSystemd),
    });
    if (flags.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log('✅ Antigravity 自动续接助手已在 Windows 上干净卸载。');
      console.log(`   - 数据目录 (${result.purgedData ? '已彻底清空' : '已保留配置与归档'}): ${result.dataDir}`);
    }
    return;
  }

  const uninstallScript = path.join(PROJECT_ROOT, 'scripts', 'uninstall-linux.sh');
  if (!fs.existsSync(uninstallScript)) {
    console.error(`❌ 找不到卸载脚本: ${uninstallScript}`);
    process.exit(1);
  }
  const res = spawnSync('bash', [uninstallScript, ...passthrough], {
    stdio: 'inherit',
    env: process.env,
  });
  process.exit(res.status ?? 1);
}

function printHelp() {
  console.log(`Antigravity 自动续接助手 (agy-handoff)

用法:
  agy-handoff <子命令> [选项]

子命令:
  daemon            启动后台守护进程（连接 CDP 注入聊天框胶囊并监听本地桥接端口）
  open-panel        自动确保守护进程在线，并用浏览器打开带鉴权 Token 的中文控制面板
  doctor            执行全链路环境体检（Node / LS / CDP / 代理 / 守护进程）
  status            查看当前配置、LanguageServer 与会话上下文状态
  trigger           手动触发交接或演练（支持 --cid <ID> / --simulate / --copy-only / --cancel / --snooze）
  install           跨平台一键安装（Linux 执行 install-linux.sh，Windows 自动部署插件/自启/快捷方式）
  install-desktop   安装 CLI 包装入口及桌面 / 应用菜单快捷方式
  uninstall         干净卸载服务、插件与快捷方式（支持 --purge-data / --no-systemd / --yes）

常用选项:
  --cid <ID>        指定会话 UUID
  --home <DIR>      指定模拟/自定义 HOME 目录
  --platform <OS>   指定目标平台（win32 / linux / darwin，默认自动检测）
  --no-lnk                  Windows 安装时跳过修改 Antigravity .lnk 快捷方式
  --no-autostart            Windows 安装时跳过注册开机自启与开始菜单快捷方式
  --with-desktop-shortcut   可选：额外在桌面创建控制面板快捷方式（默认仅写入应用/开始菜单）
  --once                    daemon 单次轮询后退出（调试用）
  --no-open         open-panel 仅输出 URL 不自动打开浏览器
  --json            以 JSON 格式输出结果
  -v, --version     显示当前版本号
  -h, --help        显示本帮助信息`);
}

async function main() {
  const { subcommand, flags, passthrough } = parseArgs(process.argv);
  if (subcommand === 'version') {
    const version = readPackageVersion();
    if (flags.json) {
      console.log(JSON.stringify({ ok: true, name: 'antigravity-auto-handoff', version }));
    } else {
      console.log(version);
    }
    return;
  }
  const dataDir = resolveDataDir(flags.home);
  const geminiDir = resolveGeminiDir(flags.geminiDir, flags.home);

  switch (subcommand) {
    case 'daemon':
      await cmdDaemon(dataDir, geminiDir, flags);
      break;
    case 'open-panel':
      await cmdOpenPanel(dataDir, geminiDir, flags);
      break;
    case 'doctor':
      await cmdDoctor(dataDir, geminiDir, flags);
      break;
    case 'status':
      await cmdStatus(dataDir, geminiDir, flags);
      break;
    case 'trigger':
      await cmdTrigger(dataDir, geminiDir, flags);
      break;
    case 'install':
      await cmdInstall(dataDir, geminiDir, flags, passthrough);
      break;
    case 'install-desktop':
      cmdInstallDesktop(flags);
      break;
    case 'uninstall':
      cmdUninstall(passthrough, flags, dataDir);
      break;
    case 'help':
    default:
      printHelp();
      if (subcommand !== 'help') {
        process.exitCode = 1;
      }
      break;
  }
}

const isCliEntry = (() => {
  if (!process.argv[1]) return false;
  try {
    const a = fs.realpathSync(process.argv[1]);
    const b = fs.realpathSync(__filename);
    return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
  } catch {
    const a = path.resolve(process.argv[1]);
    const b = path.resolve(__filename);
    return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
  }
})();

if (isCliEntry) {
  main().catch((err) => {
    console.error(`❌ [agy-handoff] 执行出错: ${err?.message || err}`);
    process.exit(1);
  });
}
