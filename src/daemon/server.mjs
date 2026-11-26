/**
 * Antigravity Auto-Handoff Background Daemon, Loopback Bridge HTTP Server & Doctor.
 */

import { execFile, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import {
  DEFAULT_CONFIG,
  atomicWriteFileSync,
  getDataDir,
  loadConfig,
  normalizeConfig,
  saveConfig,
} from '../core/config.mjs';
import { createContextTracker } from '../core/context-tracker.mjs';
import { buildHandoffPackage } from '../core/handoff-builder.mjs';
import {
  cleanChildEnv,
  copyTextToClipboard,
  discoverLanguageServers,
  dispatchNewConversation,
  getTrajectorySummaries,
} from '../core/ls-client.mjs';
import { PS_LNK_HELPER_BLOCK } from '../core/win-shortcut.mjs';
import {
  createHandoffStateMachine,
  formatHandoffTitle,
  parseHandoffTitle,
} from '../core/state-machine.mjs';
import {
  isLoopbackHostname,
  probeCdpTargets,
  readArgvRemoteDebuggingPorts,
  selectHubTargets,
  syncCdpWidgets,
} from './cdp-client.mjs';
import { renderStandalonePanelHtml } from '../ui/standalone-panel.mjs';

function writePrivateFileSync(targetPath, content, { mode = 0o600 } = {}) {
  atomicWriteFileSync(targetPath, content, { mode });
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(targetPath, mode);
    } catch {
      // Ignore chmod error on non-POSIX filesystems
    }
  }
}

function isSamePath(a, b, platform = process.platform) {
  if (!a || !b) return false;
  if (platform === 'win32') {
    return path.win32.resolve(a).toLowerCase() === path.win32.resolve(b).toLowerCase();
  }
  return path.resolve(a) === path.resolve(b);
}

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_WIDGET_PATH = path.resolve(__dirname, '../ui/chatbar-widget.js');
const MAX_BODY_BYTES = 64 * 1024;
const WIDGET_VERSION = '1.2.0';
const PENDING_NAVIGATE_TTL_MS = 10 * 60 * 1000;
const MAX_WATCHED_CIDS = 64;
const WIN_LNK_AUTO_HEAL_INTERVAL_MS = 5 * 60 * 1000;

export function isAllowedLoopbackOrigin(origin) {
  if (typeof origin !== 'string' || !origin.trim()) return false;
  try {
    const parsed = new URL(origin.trim());
    if (parsed.protocol === 'vscode-file:') return true;
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return isLoopbackHostname(parsed.hostname);
  } catch {
    return false;
  }
}

function timingSafeTokenEqual(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function setCorsHeaders(res, req, origin) {
  if (!origin || !isAllowedLoopbackOrigin(origin)) return;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Handoff-Token');
  res.setHeader('Access-Control-Max-Age', '600');
  if (String(req.headers['access-control-request-private-network'] || '').toLowerCase() === 'true') {
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      total += buf.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on('error', reject);
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
  });
}

function isPidAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

export function resolveAgentapiPath(geminiAntigravityDir, { platform = process.platform, homeDir = os.homedir(), env = process.env } = {}) {
  const agyDir =
    (typeof geminiAntigravityDir === 'string' && geminiAntigravityDir.trim()) ||
    (typeof env?.AGY_GEMINI_DIR === 'string' && env.AGY_GEMINI_DIR.trim()) ||
    path.join(homeDir, '.gemini', 'antigravity');
  const binDirs = [path.join(agyDir, 'bin')];
  const homeDefaultBin = path.join(homeDir, '.gemini', 'antigravity', 'bin');
  if (!geminiAntigravityDir && !binDirs.includes(homeDefaultBin)) {
    binDirs.push(homeDefaultBin);
  }

  if (platform === 'win32') {
    const winNames = ['agentapi.exe', 'agentapi.cmd', 'agentapi.bat', 'agentapi'];
    for (const dir of binDirs) {
      for (const name of winNames) {
        const candidate = path.join(dir, name);
        try {
          if (fs.statSync(candidate).isFile()) {
            return candidate;
          }
        } catch {
          // Try next candidate
        }
      }
    }
    return null;
  }

  for (const dir of binDirs) {
    const known = path.join(dir, 'agentapi');
    try {
      fs.accessSync(known, fs.constants.X_OK);
      return known;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function inferWindowsShortcutLocation(shortcutPath) {
  const p = String(shortcutPath || '');
  if (/[\\/]User Pinned[\\/]TaskBar[\\/]/i.test(p)) return 'taskbar';
  if (/[\\/](Desktop|桌面)[\\/]/i.test(p)) return 'desktop';
  if (/[\\/]Start Menu[\\/]/i.test(p)) return 'programs';
  return 'other';
}

function normalizeShortcutRecord(item) {
  if (!item || typeof item !== 'object') return null;
  const p = String(item.path || '').trim();
  if (!p) return null;
  const location =
    typeof item.location === 'string' && item.location.trim()
      ? item.location.trim().toLowerCase()
      : inferWindowsShortcutLocation(p);
  return {
    path: p,
    target: String(item.target || ''),
    arguments: String(item.arguments || ''),
    hasCdpFlag: Boolean(item.hasCdpFlag),
    hasProxy: Boolean(item.hasProxy),
    location,
  };
}

function normalizeWrapperRecord(item) {
  if (!item || typeof item !== 'object') return null;
  const p = String(item.path || '').trim();
  if (!p) return null;
  const location =
    typeof item.location === 'string' && item.location.trim()
      ? item.location.trim().toLowerCase()
      : inferWindowsShortcutLocation(p);
  return {
    path: p,
    name: String(item.name || path.win32.basename(p)),
    target: String(item.target || ''),
    arguments: String(item.arguments || ''),
    location,
  };
}

function inspectWindowsShortcutsViaPowerShell({ env = process.env, spawnSyncFn = spawnSync } = {}) {
  const psScript = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;',
    '$ErrorActionPreference = "SilentlyContinue";',
    PS_LNK_HELPER_BLOCK,
    '$desktopDirs = @(',
    '  [Environment]::GetFolderPath("Desktop"),',
    '  [Environment]::GetFolderPath("CommonDesktopDirectory")',
    ');',
    'if ($env:USERPROFILE) {',
    '  $desktopDirs += (Join-Path $env:USERPROFILE "Desktop");',
    '  $desktopDirs += (Join-Path $env:USERPROFILE "桌面");',
    '}',
    'if ($env:OneDrive) {',
    '  $desktopDirs += (Join-Path $env:OneDrive "Desktop");',
    '  $desktopDirs += (Join-Path $env:OneDrive "桌面");',
    '}',
    '$taskbarDirs = @();',
    'if ($env:APPDATA) {',
    '  $taskbarDirs += (Join-Path $env:APPDATA "Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar");',
    '}',
    'if ($env:USERPROFILE) {',
    '  $taskbarDirs += (Join-Path $env:USERPROFILE "AppData\\Roaming\\Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar");',
    '}',
    '$programDirs = @(',
    '  [Environment]::GetFolderPath("Programs"),',
    '  [Environment]::GetFolderPath("CommonPrograms")',
    ');',
    '$seen = @{};',
    '$matched = @();',
    '$skippedWrappers = @();',
    '$scanSpecs = @();',
    'foreach ($d in ($desktopDirs | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique)) {',
    '  $scanSpecs += [PSCustomObject]@{ dir = $d; recurse = $false; location = "desktop" };',
    '}',
    'foreach ($d in ($taskbarDirs | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique)) {',
    '  $scanSpecs += [PSCustomObject]@{ dir = $d; recurse = $false; location = "taskbar" };',
    '}',
    'foreach ($d in ($programDirs | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique)) {',
    '  $scanSpecs += [PSCustomObject]@{ dir = $d; recurse = $true; location = "programs" };',
    '}',
    'foreach ($spec in $scanSpecs) {',
    '  $items = if ($spec.recurse) { Get-ChildItem -Path $spec.dir -Filter "*.lnk" -Recurse } else { Get-ChildItem -Path $spec.dir -Filter "*.lnk" };',
    '  foreach ($lnk in $items) {',
    '    if ($seen.ContainsKey($lnk.FullName)) { continue }',
    '    $seen[$lnk.FullName] = $true;',
    '    if ($lnk.Name -eq "Antigravity 自动续接助手.lnk") { continue }',
    '    try {',
    '      $info = [AgyHandoffWin.LnkHelper]::ReadLnk($lnk.FullName);',
    '      $target = [string]$info[0];',
    '      $args = [string]$info[1];',
    '      $isDirectExe = ($target -match "(?i)(^|[\\\\/])Antigravity( - Insiders)?\\.exe$");',
    '      if ($isDirectExe) {',
    '        $matched += [PSCustomObject]@{',
    '          path = $lnk.FullName;',
    '          target = $target;',
    '          arguments = $args;',
    '          hasCdpFlag = ($args -match "(?i)(^|\\s)--remote-debugging-port(=|\\s|$)");',
    '          hasProxy = ($args -match "(?i)--proxy-server");',
    '          location = $spec.location;',
    '        };',
    '      } elseif ($lnk.Name -match "(?i)^Antigravity.*\\.lnk$") {',
    '        $skippedWrappers += [PSCustomObject]@{',
    '          path = $lnk.FullName;',
    '          name = $lnk.Name;',
    '          target = $target;',
    '          arguments = $args;',
    '          location = $spec.location;',
    '        };',
    '      }',
    '    } catch {}',
    '  }',
    '}',
    '[PSCustomObject]@{ shortcuts = @($matched); skippedWrappers = @($skippedWrappers) } | ConvertTo-Json -Depth 4 -Compress;',
  ].join('\n');

  try {
    const psArgs =
      spawnSyncFn === spawnSync
        ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(psScript, 'utf16le').toString('base64')]
        : ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript];
    const res = spawnSyncFn(
      'powershell.exe',
      psArgs,
      {
        encoding: 'utf8',
        timeout: 5000,
        windowsHide: true,
        env: cleanChildEnv(env, { platform: 'win32' }),
      },
    );
    if (!res || res.status !== 0 || !res.stdout) {
      return { shortcuts: [], skippedWrappers: [] };
    }
    const cleanOut = String(res.stdout).replace(/^\uFEFF/, '').trim();
    if (!cleanOut) return { shortcuts: [], skippedWrappers: [] };
    const parsed = JSON.parse(cleanOut);
    if (Array.isArray(parsed)) {
      return {
        shortcuts: parsed.map(normalizeShortcutRecord).filter(Boolean),
        skippedWrappers: [],
      };
    }
    if (parsed && typeof parsed === 'object') {
      if ('shortcuts' in parsed || 'skippedWrappers' in parsed) {
        const rawShortcuts = Array.isArray(parsed.shortcuts)
          ? parsed.shortcuts
          : parsed.shortcuts
            ? [parsed.shortcuts]
            : [];
        const rawWrappers = Array.isArray(parsed.skippedWrappers)
          ? parsed.skippedWrappers
          : parsed.skippedWrappers
            ? [parsed.skippedWrappers]
            : [];
        return {
          shortcuts: rawShortcuts.map(normalizeShortcutRecord).filter(Boolean),
          skippedWrappers: rawWrappers.map(normalizeWrapperRecord).filter(Boolean),
        };
      }
      const single = normalizeShortcutRecord(parsed);
      return {
        shortcuts: single ? [single] : [],
        skippedWrappers: [],
      };
    }
    return { shortcuts: [], skippedWrappers: [] };
  } catch {
    return { shortcuts: [], skippedWrappers: [] };
  }
}

export function inspectRunningAntigravityProcessWindows({
  env = process.env,
  spawnSyncFn = spawnSync,
} = {}) {
  const psScript = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;',
    '$ErrorActionPreference = "SilentlyContinue";',
    '$procs = @(',
    '  Get-CimInstance Win32_Process -Filter "Name = \'Antigravity.exe\' OR Name = \'Antigravity - Insiders.exe\'" |',
    '    Where-Object {',
    '      $cl = [string]$_.CommandLine;',
    '      ($cl -notmatch "(?i)(^|\\s)--type=") -and',
    '      ($cl -notmatch "(?i)(^|\\s)--import=") -and',
    '      ($cl -notmatch "(?i)\\.(mjs|cjs|js)(\\s|""|\'|$)") -and',
    '      ($cl -notmatch "(?i)(^|\\s)(--test|--check|--eval|-e|-p|--print|--version|-v)(\\s|$)")',
    '    } |',
    '    ForEach-Object {',
    '      $cl = [string]$_.CommandLine;',
    '      [PSCustomObject]@{',
    '        pid = [int]$_.ProcessId;',
    '        name = [string]$_.Name;',
    '        commandLine = $cl;',
    '        hasCdpFlag = ($cl -match "(?i)(^|\\s)--remote-debugging-port(=|\\s|$)");',
    '      }',
    '    }',
    ');',
    '[PSCustomObject]@{ processes = $procs } | ConvertTo-Json -Depth 4 -Compress;',
  ].join('\n');

  try {
    const psArgs =
      spawnSyncFn === spawnSync
        ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(psScript, 'utf16le').toString('base64')]
        : ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript];
    const res = spawnSyncFn(
      'powershell.exe',
      psArgs,
      {
        encoding: 'utf8',
        timeout: 5000,
        windowsHide: true,
        env: cleanChildEnv(env, { platform: 'win32' }),
      },
    );
    if (!res || res.status !== 0 || !res.stdout) {
      return [];
    }
    const cleanOut = String(res.stdout).replace(/^\uFEFF/, '').trim();
    if (!cleanOut) return [];
    const parsed = JSON.parse(cleanOut);
    const rawList = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && 'processes' in parsed
        ? Array.isArray(parsed.processes)
          ? parsed.processes
          : parsed.processes
            ? [parsed.processes]
            : []
        : parsed && typeof parsed === 'object'
          ? [parsed]
          : [];

    const out = [];
    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue;
      const pid = Number(item.pid ?? item.ProcessId);
      const name = String(item.name ?? item.Name ?? '').trim();
      if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid) continue;
      if (!name || !/antigravity/i.test(name)) continue;
      const commandLine = String(item.commandLine ?? item.CommandLine ?? '');
      const hasCdpFlag =
        typeof item.hasCdpFlag === 'boolean'
          ? item.hasCdpFlag
          : /(^|\s)--remote-debugging-port(=|\s|$)/i.test(commandLine);
      out.push({ pid, name, commandLine, hasCdpFlag });
    }
    return out;
  } catch {
    return [];
  }
}

export function inspectLauncherEntry(options = {}) {
  const opts = typeof options === 'string' ? { desktopPath: options } : (options || {});
  const {
    desktopPath,
    platform = process.platform,
    homeDir = os.homedir(),
    env = process.env,
    spawnSyncFn = spawnSync,
  } = opts;

  if (platform === 'win32') {
    const explicitHome = typeof opts.homeDir === 'string' && opts.homeDir.trim() ? opts.homeDir.trim() : '';
    const winHome =
      explicitHome ||
      (typeof env?.USERPROFILE === 'string' && env.USERPROFILE.trim()) ||
      os.homedir();
    const isIsolatedHome = !isSamePath(winHome, os.homedir(), 'win32');
    const argvPath = path.join(winHome, '.antigravity', 'argv.json');
    const argvPorts = readArgvRemoteDebuggingPorts({ homedir: winHome, env });
    const hasArgvPort = argvPorts.length > 0;

    // Avoid scanning the real host Desktop/TaskBar/Start Menu when inspecting an isolated homeDir
    // unless spawnSyncFn has been explicitly mocked by a caller/test.
    const canRunPowerShell =
      spawnSyncFn !== spawnSync || (process.platform === 'win32' && !isIsolatedHome);
    const shortcutScan = canRunPowerShell
      ? inspectWindowsShortcutsViaPowerShell({ env, spawnSyncFn })
      : { shortcuts: [], skippedWrappers: [] };
    const shortcuts = shortcutScan.shortcuts || [];
    const skippedWrappers = shortcutScan.skippedWrappers || [];
    const cdpShortcut = shortcuts.find((s) => Boolean(s && s.hasCdpFlag));
    const anyShortcut = cdpShortcut || shortcuts[0] || skippedWrappers[0] || null;
    const hasCdpFlag = Boolean(cdpShortcut);
    const hasProxy = shortcuts.some((s) => Boolean(s && s.hasProxy));
    const shadowingDirect = shortcuts.filter(
      (s) => s && !s.hasCdpFlag && (s.location === 'desktop' || s.location === 'taskbar'),
    );
    const shadowingWrappers = skippedWrappers.filter(
      (w) => w && (w.location === 'desktop' || w.location === 'taskbar'),
    );
    const shadowedBy = [
      ...shadowingDirect.map((s) => s.path),
      ...shadowingWrappers.map((w) => w.path),
    ];
    const hasShadowing = shadowedBy.length > 0;
    const ok = hasCdpFlag && !hasShadowing;
    const resolvedPath = (anyShortcut && anyShortcut.path) || argvPath;

    let detail;
    if (ok) {
      const parts = ['快捷方式已配置 --remote-debugging-port'];
      if (hasArgvPort) parts.push(`argv.json 已配置端口 ${argvPorts[0]}`);
      if (skippedWrappers.length > 0) {
        parts.push(`另有 ${skippedWrappers.length} 个开始菜单非直连包装快捷方式`);
      }
      detail = `已开启 CDP 调试（${parts.join(' + ')}）`;
    } else if (hasCdpFlag && hasShadowing) {
      const warnParts = [];
      if (shadowingWrappers.length > 0) {
        const samples = shadowingWrappers
          .map((w) => `${w.path} -> ${w.target || '未知目标'}`)
          .join('；');
        warnParts.push(`桌面/任务栏存在未校验的包装快捷方式（${samples}），启动时可能跳过 --remote-debugging-port`);
      }
      if (shadowingDirect.length > 0) {
        const samples = shadowingDirect.map((s) => s.path).join('；');
        warnParts.push(`桌面/任务栏直连快捷方式缺少 --remote-debugging-port（${samples}）`);
      }
      if (hasArgvPort) {
        warnParts.push(`独立桌面端不读取 argv.json 端口 ${argvPorts[0]}`);
      }
      detail = `快捷方式 CDP 配置存在覆盖风险：${warnParts.join('；')}。请运行 agy-handoff install 补全或替换为直连 Antigravity.exe --remote-debugging-port=0 后完全重启 Antigravity`;
    } else if (hasArgvPort) {
      const wrapperWarn =
        skippedWrappers.length > 0
          ? `；另检测到非直连包装快捷方式（${skippedWrappers.map((w) => `${w.path} -> ${w.target || '未知目标'}`).join('；')}）`
          : '';
      detail = `仅在 argv.json 配置了端口 ${argvPorts[0]}，但未检测到带 --remote-debugging-port 参数的直连快捷方式（独立桌面端不读取 argv.json${wrapperWarn}；请运行 agy-handoff install 补全桌面/任务栏/开始菜单快捷方式后完全重启 Antigravity）`;
    } else if (skippedWrappers.length > 0) {
      const samples = skippedWrappers
        .map((w) => `${w.path} -> ${w.target || '未知目标'}`)
        .join('；');
      detail = `未检测到带 --remote-debugging-port 的直连快捷方式，且检测到非直连包装快捷方式（${samples}）；请替换为直指 Antigravity.exe 且带 --remote-debugging-port=0 的快捷方式后完全重启 Antigravity`;
    } else if (shortcuts.length > 0) {
      detail = '未开启 Antigravity CDP 调试通道，请运行 agy-handoff install 一键补全，或在桌面/任务栏/开始菜单 Antigravity 快捷方式目标后添加 --remote-debugging-port=0 后完全重启 Antigravity';
    } else {
      detail = '未检测到 CDP 调试配置（未找到带 --remote-debugging-port 的直连快捷方式），请运行 agy-handoff install 一键写入配置并重启 Antigravity';
    }

    return {
      ok,
      path: resolvedPath,
      hasCdpFlag,
      hasArgvPort,
      hasProxy,
      shortcuts,
      skippedWrappers,
      shadowedBy,
      detail,
    };
  }

  if (platform === 'darwin') {
    const argvPath = path.join(homeDir, '.antigravity', 'argv.json');
    const argvPorts = readArgvRemoteDebuggingPorts({ homedir: homeDir, env });
    const hasArgvPort = argvPorts.length > 0;
    return {
      ok: hasArgvPort,
      path: argvPath,
      hasCdpFlag: hasArgvPort,
      hasProxy: false,
      detail: hasArgvPort
        ? `argv.json 已配置 CDP 端口 ${argvPorts[0]}`
        : '未在 ~/.antigravity/argv.json 中检测到 remote-debugging-port，请添加后重启 Antigravity',
    };
  }

  const appsDir = path.join(homeDir, '.local', 'share', 'applications');
  let targetPath = desktopPath || path.join(appsDir, 'antigravity-app.desktop');
  if (!desktopPath && !fs.existsSync(targetPath)) {
    const altPath = path.join(appsDir, 'antigravity.desktop');
    if (fs.existsSync(altPath)) targetPath = altPath;
  }
  try {
    const raw = fs.readFileSync(targetPath, 'utf8');
    const execLine = raw.split(/\r?\n/).find((l) => l.startsWith('Exec=')) || '';
    const hasCdpFlag = execLine.includes('--remote-debugging-port');
    const hasProxy = execLine.includes('HTTPS_PROXY=') || execLine.includes('HTTP_PROXY=');
    return {
      ok: Boolean(execLine),
      path: targetPath,
      hasCdpFlag,
      hasProxy,
      detail: `${hasCdpFlag ? '已开启 CDP 调试参数' : '未配置 --remote-debugging-port'} · ${hasProxy ? '代理环境变量完好' : '无自定义代理'}`,
    };
  } catch {
    return {
      ok: false,
      path: targetPath,
      hasCdpFlag: false,
      hasProxy: false,
      detail: `未找到桌面入口 ${targetPath}`,
    };
  }
}

export async function runDoctorCheck(options = {}) {
  const {
    dataDir,
    geminiAntigravityDir,
    activePortFile,
    desktopPath,
    platform = process.platform,
    homeDir = os.homedir(),
    env = process.env,
    spawnSyncFn = spawnSync,
  } = options || {};
  const resolvedDataDir = dataDir || getDataDir();
  const agyDir =
    (typeof geminiAntigravityDir === 'string' && geminiAntigravityDir.trim()) ||
    (typeof env?.AGY_GEMINI_DIR === 'string' && env.AGY_GEMINI_DIR.trim()) ||
    path.join(homeDir, '.gemini', 'antigravity');

  const verParts = process.versions.node.split('.').map((n) => Number(n));
  const nodeOk = verParts[0] > 22 || (verParts[0] === 22 && verParts[1] >= 13);

  let servers = [];
  try {
    servers = discoverLanguageServers(agyDir);
  } catch {
    servers = [];
  }
  const lsOk = servers.length > 0;

  let agentapiPath = resolveAgentapiPath(geminiAntigravityDir, { platform, homeDir, env });
  if (!agentapiPath) {
    try {
      const locateCmd = platform === 'win32' ? 'where.exe' : 'which';
      const { stdout } = await execFileAsync(locateCmd, ['agentapi'], {
        timeout: 1500,
        windowsHide: true,
        env: cleanChildEnv(env, { platform }),
      });
      const firstMatch = String(stdout || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean);
      if (firstMatch) agentapiPath = firstMatch;
    } catch {
      agentapiPath = null;
    }
  }

  const cdpProbe = await probeCdpTargets({
    activePortFile,
    platform,
    homedir: homeDir,
    env: options && options.env !== undefined ? options.env : undefined,
    timeoutMs: 1500,
  });
  let cdpHubCount = 0;
  let cdpOk = false;
  let cdpDetail = '未发现 DevToolsActivePort';
  let runningProcesses = [];
  if (cdpProbe.ok) {
    const hubs = selectHubTargets(cdpProbe.targets);
    cdpHubCount = hubs.length;
    cdpOk = hubs.length > 0;
    cdpDetail = `端口 ${cdpProbe.port} (${cdpProbe.source}) · 已匹配 ${hubs.length} 个 Hub 页面`;
  } else if (cdpProbe.port) {
    cdpDetail = `端口 ${cdpProbe.port} 不可达: ${cdpProbe.error || '连接失败'}`;
  }

  if (platform === 'win32' && !cdpOk) {
    const explicitHome = typeof options?.homeDir === 'string' && options.homeDir.trim() ? options.homeDir.trim() : '';
    const winHome =
      explicitHome ||
      (typeof env?.USERPROFILE === 'string' && env.USERPROFILE.trim()) ||
      os.homedir();
    const isIsolatedHome = !isSamePath(winHome, os.homedir(), 'win32');
    const hasExplicitProcFn = typeof options?.inspectRunningProcessFn === 'function';
    const canInspectRunningProcess =
      hasExplicitProcFn ||
      spawnSyncFn !== spawnSync ||
      (process.platform === 'win32' && !isIsolatedHome && !activePortFile);

    if (canInspectRunningProcess) {
      runningProcesses = hasExplicitProcFn
        ? options.inspectRunningProcessFn() || []
        : inspectRunningAntigravityProcessWindows({ env, spawnSyncFn });
      const noCdpProc = runningProcesses.find((p) => p && !p.hasCdpFlag);
      const withCdpProc = runningProcesses.find((p) => p && p.hasCdpFlag);
      if (noCdpProc) {
        cdpDetail = `${cdpDetail}（检测到 ${noCdpProc.name} PID ${noCdpProc.pid} 正在运行但未携带 --remote-debugging-port 参数；独立桌面端不读取 argv.json，请彻底退出含托盘后从带该参数的快捷方式重启）`;
      } else if (withCdpProc) {
        cdpDetail = `${cdpDetail}（检测到 ${withCdpProc.name} PID ${withCdpProc.pid} 已携带 --remote-debugging-port 参数，但尚未检测到可用 CDP 调试端口，请稍候重试或检查端口占用）`;
      }
    }
  }

  const desktopEntry = inspectLauncherEntry({
    desktopPath,
    platform,
    homeDir,
    env,
    spawnSyncFn,
  });

  let daemonInfo = null;
  let daemonOk = false;
  let daemonDetail = '守护进程未运行';
  const bridgePath = path.join(resolvedDataDir, 'bridge.json');
  try {
    const raw = fs.readFileSync(bridgePath, 'utf8');
    daemonInfo = JSON.parse(raw);
    if (daemonInfo && isPidAlive(daemonInfo.pid)) {
      daemonOk = true;
      daemonDetail = `PID ${daemonInfo.pid} · 端口 ${daemonInfo.port}`;
    } else {
      daemonDetail = 'bridge.json 存在但进程已退出';
    }
  } catch {
    // Not running
  }

  const cdpCheck = { ok: cdpOk, port: cdpProbe.port, hubTargets: cdpHubCount, detail: cdpDetail };
  if (runningProcesses.length > 0) {
    cdpCheck.runningProcesses = runningProcesses;
  }

  const checks = {
    node: { ok: nodeOk, version: process.version, detail: `${process.version} (${process.execPath})` },
    languageServer: {
      ok: lsOk,
      count: servers.length,
      primaryPort: servers[0] ? servers[0].httpPort : null,
      detail: lsOk ? `在线 ${servers.length} 个实例 (端口 ${servers[0].httpPort}, v${servers[0].lsVersion || '?'})` : '未检测到活跃 LanguageServer',
    },
    agentapi: {
      ok: Boolean(agentapiPath),
      path: agentapiPath,
      detail: agentapiPath ? `可用 (${agentapiPath})` : '未找到 agentapi 可执行文件',
    },
    cdp: cdpCheck,
    desktopEntry,
    daemon: { ok: daemonOk, bridge: daemonInfo ? { pid: daemonInfo.pid, port: daemonInfo.port } : null, detail: daemonDetail },
  };

  return {
    ok: nodeOk && lsOk && cdpOk && daemonOk,
    checkedAt: new Date().toISOString(),
    checks,
  };
}

export function createBridgeHandler(ctx) {
  return async function handleBridgeRequest(req, res) {
    const origin = req.headers.origin;
    if (origin !== undefined && !isAllowedLoopbackOrigin(origin)) {
      sendJson(res, 403, { ok: false, error: 'forbidden_origin' });
      return;
    }
    if (origin) {
      setCorsHeaders(res, req, origin);
    }

    if (req.method === 'OPTIONS') {
      if (!origin) {
        sendJson(res, 403, { ok: false, error: 'missing_origin' });
        return;
      }
      res.statusCode = 204;
      res.end();
      return;
    }

    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${ctx.getPort()}`);
    const pathname = reqUrl.pathname;

    if (req.method === 'GET' && pathname === '/') {
      const providedUiToken = reqUrl.searchParams.get('token') || '';
      if (!timingSafeTokenEqual(providedUiToken, ctx.uiToken)) {
        res.statusCode = 401;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('Unauthorized: invalid UI token');
        return;
      }
      const cidParam = (reqUrl.searchParams.get('cid') || '').trim();
      const initialStatus = await ctx.getStatusPayload(cidParam);
      const doctorReport = await ctx.getDoctorReport();
      const html = renderStandalonePanelHtml({
        port: ctx.getPort(),
        token: ctx.apiToken,
        initialStatus,
        doctorReport,
      });
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(html);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/status') {
      const cid = (reqUrl.searchParams.get('cid') || reqUrl.searchParams.get('conversationId') || '').trim();
      const payload = await ctx.getStatusPayload(cid);
      sendJson(res, 200, payload);
      return;
    }

    const providedApiToken = String(req.headers['x-handoff-token'] || '');
    if (!timingSafeTokenEqual(providedApiToken, ctx.apiToken)) {
      sendJson(res, 401, { ok: false, error: 'unauthorized' });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/doctor') {
      const report = await ctx.getDoctorReport();
      sendJson(res, 200, report);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/config') {
      let patch;
      try {
        patch = await readJsonBody(req);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
        return;
      }
      const nextConfig = ctx.saveConfigFn(patch);
      sendJson(res, 200, { ok: true, config: nextConfig });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/action') {
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
        return;
      }
      const result = await ctx.executeAction(body);
      sendJson(res, result && result.statusCode ? result.statusCode : 200, result);
      return;
    }

    sendJson(res, 404, { ok: false, error: 'not_found' });
  };
}

export async function startAutoHandoffDaemon({
  dataDir,
  geminiAntigravityDir,
  activePortFile,
  homeDir,
  env,
  widgetPath = DEFAULT_WIDGET_PATH,
  runOnce = false,
  pollIntervalMs = 2500,
  cdpSyncIntervalMs = 5000,
  execFileFn,
  coreDeps = {},
} = {}) {
  const explicitHome = typeof homeDir === 'string' && homeDir.trim() ? homeDir.trim() : undefined;
  const resolvedEnv = env ?? process.env;
  const resolvedDataDir = dataDir || getDataDir(explicitHome);
  const agyDir =
    (typeof geminiAntigravityDir === 'string' && geminiAntigravityDir.trim()) ||
    (!explicitHome && typeof resolvedEnv?.AGY_GEMINI_DIR === 'string' && resolvedEnv.AGY_GEMINI_DIR.trim()) ||
    path.join(explicitHome || os.homedir(), '.gemini', 'antigravity');
  fs.mkdirSync(resolvedDataDir, { recursive: true });

  const discoverLsFn = coreDeps.discoverLanguageServers || discoverLanguageServers;
  const getTrajectoriesFn = coreDeps.getTrajectorySummaries || getTrajectorySummaries;
  const dispatchNewConvFn = coreDeps.dispatchNewConversation || dispatchNewConversation;
  const buildHandoffFn = coreDeps.buildHandoffPackage || buildHandoffPackage;
  const tracker = coreDeps.contextTracker || createContextTracker({ geminiAntigravityDir: agyDir });
  const stateMachine = coreDeps.stateMachine || createHandoffStateMachine({ dataDir: resolvedDataDir });

  let cachedCfgStatKey = '';
  let cachedCfgVal = null;

  const readCfg = () => {
    if (coreDeps.loadConfig) return coreDeps.loadConfig(resolvedDataDir);
    if (!dataDir && !explicitHome) return loadConfig();
    const cfgPath = path.join(resolvedDataDir, 'config.json');
    try {
      const st = fs.statSync(cfgPath);
      const key = `${st.mtimeMs}:${st.size}`;
      if (cachedCfgVal && cachedCfgStatKey === key) return cachedCfgVal;
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, ''));
      cachedCfgVal = normalizeConfig(parsed);
      cachedCfgStatKey = key;
      return cachedCfgVal;
    } catch {
      return { ...DEFAULT_CONFIG };
    }
  };

  const writeCfg = (patch) => {
    if (coreDeps.saveConfig) return coreDeps.saveConfig(patch, resolvedDataDir);
    if (!dataDir && !explicitHome) return saveConfig(patch);
    const merged = normalizeConfig({ ...readCfg(), ...(patch && typeof patch === 'object' ? patch : {}) });
    const target = path.join(resolvedDataDir, 'config.json');
    writePrivateFileSync(target, JSON.stringify(merged, null, 2) + '\n', { mode: 0o600 });
    cachedCfgVal = merged;
    try {
      const st = fs.statSync(target);
      cachedCfgStatKey = `${st.mtimeMs}:${st.size}`;
    } catch {
      cachedCfgStatKey = '';
    }
    return merged;
  };

  const apiToken = crypto.randomBytes(32).toString('hex');
  const uiToken = crypto.randomBytes(32).toString('hex');
  const startedAt = new Date().toISOString();
  const watchedCids = new Set();
  const pendingNavigateMap = new Map();
  let lastActiveCid = '';
  let lastTickAt = null;
  let lastCdpSync = null;
  let lastWinLnkAutoHealAt = 0;

  function addWatchedCid(cid) {
    const clean = typeof cid === 'string' ? cid.trim() : '';
    if (!clean) return;
    if (watchedCids.has(clean)) {
      watchedCids.delete(clean);
    }
    watchedCids.add(clean);
    while (watchedCids.size > MAX_WATCHED_CIDS) {
      const oldest = watchedCids.values().next().value;
      if (oldest === undefined) break;
      watchedCids.delete(oldest);
    }
  }

  function prunePendingNavigateMap(now = Date.now()) {
    for (const [key, entry] of pendingNavigateMap.entries()) {
      if (!entry || now - Number(entry.createdAt || 0) > PENDING_NAVIGATE_TTL_MS) {
        pendingNavigateMap.delete(key);
      }
    }
  }

  async function resolvePrimaryServer() {
    try {
      const servers = discoverLsFn(agyDir);
      return Array.isArray(servers) && servers.length > 0 ? servers[0] : null;
    } catch {
      return null;
    }
  }

  async function executeHandoffForCid(
    cid,
    {
      manual = false,
      projectIdOverride = '',
      switchBehaviorOverride = '',
      copyToClipboardOverride = undefined,
      desktopNotifyOverride = undefined,
    } = {},
  ) {
    if (!cid) return { ok: false, error: 'missing_conversation_id' };
    const server = await resolvePrimaryServer();
    const snapshot = await tracker.getSessionSnapshot(cid, server, { includeTrajectoryModel: true });
    const config = readCfg();
    const lock = stateMachine.acquireExecutionLock(cid, { forceManual: manual });
    if (!lock.ok) {
      return { ok: false, error: lock.reason || 'locked', snapshot };
    }

    try {
      const nextHandoffNumber =
        typeof stateMachine.computeNextHandoffNumber === 'function'
          ? stateMachine.computeNextHandoffNumber(cid, snapshot.title || '')
          : (() => {
              const parentLin =
                typeof stateMachine.getLineage === 'function' ? stateMachine.getLineage(cid) : null;
              const { titleNumber } = parseHandoffTitle(snapshot.title || '');
              return (
                Math.max(
                  Number(parentLin?.handoffNumber || 0),
                  Number(parentLin?.chainDepth || 0),
                  titleNumber,
                ) + 1
              );
            })();
      const nextTitle = formatHandoffTitle(snapshot.title || '', nextHandoffNumber);
      const targetModel = snapshot.model || snapshot.modelEnum || '';
      const modelCandidates = [snapshot.model, snapshot.modelEnum, snapshot.modelDisplayName].filter(
        (v) => typeof v === 'string' && v.trim(),
      );

      const pkg = buildHandoffFn({
        conversationId: cid,
        title: snapshot.title || '自动续接会话',
        projectId: projectIdOverride || snapshot.projectId || '',
        model: targetModel,
        handoffNumber: nextHandoffNumber,
        workspacePaths: snapshot.workspacePaths || [],
        geminiAntigravityDir: agyDir,
        dataDir: resolvedDataDir,
      });

      const dispatch = await dispatchNewConvFn({
        server,
        projectId: projectIdOverride || snapshot.projectId || '',
        title: nextTitle,
        model: targetModel,
        modelCandidates,
        promptText: pkg.promptText,
        copyToClipboard:
          typeof copyToClipboardOverride === 'boolean' ? copyToClipboardOverride : config.copyToClipboard !== false,
        desktopNotify:
          typeof desktopNotifyOverride === 'boolean' ? desktopNotifyOverride : config.desktopNotify !== false,
        execFileFn,
        geminiAntigravityDir: agyDir,
      });

      const requestedModel = dispatch?.requestedModel || targetModel;
      const modelFallbackUsed = Boolean(dispatch?.modelFallbackUsed);
      const effectiveModel = modelFallbackUsed
        ? String(dispatch?.effectiveModel || dispatch?.appliedModel || '')
        : String(dispatch?.effectiveModel || dispatch?.appliedModel || requestedModel || '');
      const effectiveModelDisplayName = modelFallbackUsed
        ? String(dispatch?.effectiveModelDisplayName || '')
        : String(dispatch?.effectiveModelDisplayName || snapshot.modelDisplayName || '');
      const modelWarning = String(dispatch?.modelWarning || '');
      const modelVerified = Boolean(dispatch?.modelVerified);

      if (dispatch && dispatch.ok && dispatch.newConversationId) {
        stateMachine.recordHandoffSuccess({
          oldConversationId: cid,
          newConversationId: dispatch.newConversationId,
          manual,
          // Leave child floorTokens unset (null) so evaluate() captures the child's own initial tokens.
          floorTokens: 0,
          archivePath: pkg.archivePath || '',
          handoffNumber: nextHandoffNumber,
          title: nextTitle,
        });
        const effectiveSwitchBehavior =
          switchBehaviorOverride === 'navigate' || switchBehaviorOverride === 'background'
            ? switchBehaviorOverride
            : config.switchBehavior;
        prunePendingNavigateMap();
        pendingNavigateMap.set(cid, {
          newConversationId: dispatch.newConversationId,
          switchBehavior: effectiveSwitchBehavior,
          handoffNumber: nextHandoffNumber,
          title: nextTitle,
          requestedModel,
          effectiveModel,
          effectiveModelDisplayName,
          modelFallbackUsed,
          modelWarning,
          createdAt: Date.now(),
        });
        return {
          ok: true,
          tier: dispatch.tier,
          newConversationId: dispatch.newConversationId,
          handoffNumber: nextHandoffNumber,
          title: nextTitle,
          switchBehavior: effectiveSwitchBehavior,
          requestedModel,
          effectiveModel,
          effectiveModelDisplayName,
          modelVerified,
          modelFallbackUsed,
          modelWarning,
          archivePath: pkg.archivePath,
          summary: pkg.summary,
          snapshot,
        };
      }

      stateMachine.releaseExecutionLock(cid);
      return {
        ok: false,
        tier: dispatch ? dispatch.tier : 'clipboard',
        handoffNumber: nextHandoffNumber,
        title: nextTitle,
        requestedModel,
        effectiveModel,
        effectiveModelDisplayName,
        modelVerified,
        modelFallbackUsed,
        modelWarning,
        archivePath: pkg.archivePath,
        error: (dispatch && dispatch.error) || 'dispatch_failed',
        snapshot,
      };
    } catch (err) {
      stateMachine.releaseExecutionLock(cid);
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        snapshot,
      };
    }
  }

  async function getStatusPayload(cid) {
    prunePendingNavigateMap();
    const targetCid = cid || lastActiveCid || '';
    if (targetCid) addWatchedCid(targetCid);
    const config = readCfg();
    const server = await resolvePrimaryServer();

    let snapshot = null;
    let decision = null;
    let lineage = null;
    if (targetCid) {
      snapshot = await tracker.getSessionSnapshot(targetCid, server);
      decision = stateMachine.evaluate(snapshot, config);
      lineage = stateMachine.getLineage(targetCid);
    }

    const nav = targetCid ? pendingNavigateMap.get(targetCid) || null : null;

    let recentHandoffs = [];
    try {
      const ledgerRaw = fs.readFileSync(path.join(resolvedDataDir, 'ledger.json'), 'utf8');
      const ledgerObj = JSON.parse(ledgerRaw);
      const sessions = ledgerObj && ledgerObj.sessions ? Object.values(ledgerObj.sessions) : [];
      recentHandoffs = sessions
        .filter((s) => s && s.parentId)
        .map((s) => ({
          oldConversationId: s.parentId,
          newConversationId: s.conversationId || '',
          archivePath: s.lastArchivePath || '',
          chainDepth: s.chainDepth || 1,
          handoffNumber: s.handoffNumber || s.chainDepth || 1,
          ...(s.title ? { title: s.title } : {}),
        }))
        .slice(-10)
        .reverse();
    } catch {
      recentHandoffs = [];
    }

    return {
      ok: true,
      config,
      daemon: {
        pid: process.pid,
        startedAt,
        lastTickAt,
        cdp: lastCdpSync,
        lsConnected: Boolean(server),
      },
      snapshot,
      decision,
      lineage,
      recentHandoffs,
      pendingNavigateTo: nav,
      bridge: {
        port: serverPort,
        url: `http://127.0.0.1:${serverPort}`,
      },
    };
  }

  async function executeAction(body = {}) {
    const action = String(body.action || '').trim();
    const cid = String(body.cid || body.conversationId || lastActiveCid || '').trim();
    const projectId = String(body.projectId || '').trim();
    const switchBehaviorOverride =
      body.switchBehavior === 'navigate' || body.switchBehavior === 'background' ? body.switchBehavior : '';
    if (cid) addWatchedCid(cid);

    const config = readCfg();
    const server = await resolvePrimaryServer();

    if (action === 'triggerNow') {
      return executeHandoffForCid(cid, {
        manual: true,
        projectIdOverride: projectId,
        switchBehaviorOverride,
        copyToClipboardOverride: typeof body.copyToClipboard === 'boolean' ? body.copyToClipboard : undefined,
        desktopNotifyOverride: typeof body.desktopNotify === 'boolean' ? body.desktopNotify : undefined,
      });
    }

    if (action === 'simulate') {
      if (!cid) return { ok: false, error: 'missing_conversation_id', statusCode: 400 };
      stateMachine.startSimulation(cid, config.countdownSec || 8);
      const snapshot = await tracker.getSessionSnapshot(cid, server);
      const decision = stateMachine.evaluate(snapshot, config);
      return { ok: true, decision, snapshot };
    }

    if (action === 'cancel') {
      if (!cid) return { ok: false, error: 'missing_conversation_id', statusCode: 400 };
      stateMachine.cancelCountdown(cid);
      const snapshot = await tracker.getSessionSnapshot(cid, server);
      const decision = stateMachine.evaluate(snapshot, config);
      return { ok: true, decision, snapshot };
    }

    if (action === 'snooze') {
      if (!cid) return { ok: false, error: 'missing_conversation_id', statusCode: 400 };
      const durationMs = Number(body.durationMs) > 0 ? Number(body.durationMs) : 5 * 60 * 1000;
      stateMachine.snooze(cid, durationMs);
      const snapshot = await tracker.getSessionSnapshot(cid, server);
      const decision = stateMachine.evaluate(snapshot, config);
      return { ok: true, decision, snapshot };
    }

    if (action === 'typing') {
      if (!cid) return { ok: true };
      stateMachine.setUserTyping(cid, Boolean(body.isTyping));
      const snapshot = await tracker.getSessionSnapshot(cid, server);
      const decision = stateMachine.evaluate(snapshot, config);
      return { ok: true, decision };
    }

    if (action === 'copyBrief') {
      if (!cid) return { ok: false, error: 'missing_conversation_id', statusCode: 400 };
      const snapshot = await tracker.getSessionSnapshot(cid, server, { includeTrajectoryModel: true });
      const pkg = buildHandoffFn({
        conversationId: cid,
        title: snapshot.title || '交接简报',
        projectId: projectId || snapshot.projectId || '',
        model: snapshot.model || snapshot.modelEnum || '',
        workspacePaths: snapshot.workspacePaths || [],
        geminiAntigravityDir: agyDir,
        dataDir: resolvedDataDir,
      });
      const clipRes = await copyTextToClipboard(pkg.promptText, execFileFn);
      return { ok: true, copied: Boolean(clipRes && clipRes.ok), archivePath: pkg.archivePath, summary: pkg.summary };
    }

    if (action === 'notifyStop') {
      if (cid) {
        lastActiveCid = cid;
        const snapshot = await tracker.getSessionSnapshot(cid, server);
        const decision = stateMachine.evaluate(snapshot, config);
        return { ok: true, decision, snapshot };
      }
      return { ok: true };
    }

    return { ok: false, error: `unknown_action: ${action}`, statusCode: 400 };
  }

  let serverPort = 0;
  const bridgeHandler = createBridgeHandler({
    apiToken,
    uiToken,
    getPort: () => serverPort,
    getStatusPayload,
    getDoctorReport: async () => {
      const report = await runDoctorCheck({
        dataDir: resolvedDataDir,
        geminiAntigravityDir: agyDir,
        activePortFile,
        ...(explicitHome ? { homeDir: explicitHome } : {}),
        ...(env !== undefined ? { env } : {}),
      });
      if (report && report.checks && report.checks.cdp) {
        report.checks.cdp.lastSync = lastCdpSync;
        if (lastCdpSync && Array.isArray(lastCdpSync.errors) && lastCdpSync.errors.length > 0) {
          const firstErr = lastCdpSync.errors[0]?.error || '未知注入错误';
          report.checks.cdp.detail = `${report.checks.cdp.detail} · 最近注入异常(${lastCdpSync.errors.length}): ${firstErr}`;
        } else if (report.checks.cdp.ok && lastCdpSync && lastCdpSync.ok) {
          report.checks.cdp.detail = `${report.checks.cdp.detail} · 已挂载 ${lastCdpSync.mountedCount ?? lastCdpSync.targets ?? 0}/${lastCdpSync.targets ?? 0} 个窗口胶囊`;
        }
      }
      return report;
    },
    saveConfigFn: writeCfg,
    executeAction,
  });

  const httpServer = http.createServer((req, res) => {
    bridgeHandler(req, res).catch((err) => {
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    });
  });

  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(0, '127.0.0.1', () => {
      httpServer.removeListener('error', reject);
      const addr = httpServer.address();
      serverPort = addr && typeof addr === 'object' ? addr.port : 0;
      resolve();
    });
  });

  const bridgeUrl = `http://127.0.0.1:${serverPort}`;
  const consoleUrl = `${bridgeUrl}/?token=${uiToken}`;
  const bridgePath = path.join(resolvedDataDir, 'bridge.json');
  const pidPath = path.join(resolvedDataDir, 'daemon.pid');

  const bridgePayload = {
    pid: process.pid,
    host: '127.0.0.1',
    port: serverPort,
    token: apiToken,
    uiToken,
    startedAt,
  };
  writePrivateFileSync(bridgePath, JSON.stringify(bridgePayload, null, 2), { mode: 0o600 });
  writePrivateFileSync(pidPath, `${process.pid}\n`, { mode: 0o600 });

  async function maybeAutoHealWindowsShortcuts() {
    if (process.platform !== 'win32' || runOnce || dataDir || explicitHome || !lastCdpSync || lastCdpSync.ok) {
      return;
    }
    const now = Date.now();
    if (now - lastWinLnkAutoHealAt < WIN_LNK_AUTO_HEAL_INTERVAL_MS) {
      return;
    }
    lastWinLnkAutoHealAt = now;

    const backupsDir = path.join(resolvedDataDir, 'backups');
    const escPs = (v) => String(v || '').replace(/'/g, "''");
    const psScript = [
      '$ErrorActionPreference = "SilentlyContinue";',
      'try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {};',
      PS_LNK_HELPER_BLOCK,
      `$backupDir = '${escPs(backupsDir)}';`,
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
      '$seen = @{};',
      'foreach ($d in ($dirs | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -Unique)) {',
      '  $isPrograms = ($d -match "(?i)Programs");',
      '  $items = if ($isPrograms) { Get-ChildItem -LiteralPath $d -Filter "*.lnk" -Recurse } else { Get-ChildItem -LiteralPath $d -Filter "*.lnk" };',
      '  foreach ($lnk in $items) {',
      '    if ($seen.ContainsKey($lnk.FullName)) { continue }',
      '    $seen[$lnk.FullName] = $true;',
      '    if ($lnk.Name -eq "Antigravity 自动续接助手.lnk") { continue }',
      '    try {',
      '      $info = [AgyHandoffWin.LnkHelper]::ReadLnk($lnk.FullName);',
      '      $target = [string]$info[0];',
      '      $args = [string]$info[1];',
      '      $isDirectExe = ($target -match "(?i)(^|[\\\\/])Antigravity( - Insiders)?\\.exe$");',
      '      if ($isDirectExe -and -not ($args -match "(?i)(^|\\s)--remote-debugging-port(=|\\s|$)")) {',
      '        if (-not (Test-Path -LiteralPath $backupDir)) { New-Item -ItemType Directory -Path $backupDir -Force | Out-Null }',
      '        $bakName = ($lnk.Name -replace "[^a-zA-Z0-9._-]", "_") + "." + ([Math]::Abs([int64]$lnk.FullName.GetHashCode())) + ".bak";',
      '        Copy-Item -LiteralPath $lnk.FullName -Destination (Join-Path $backupDir $bakName) -Force;',
      '        $newArgs = (($args.Trim()) + " --remote-debugging-port=0").Trim();',
      '        [AgyHandoffWin.LnkHelper]::SetArgsAndSave($lnk.FullName, $newArgs);',
      '      }',
      '    } catch {}',
      '  }',
      '}',
    ].join('\n');

    try {
      const execFn = execFileFn || execFileAsync;
      const psArgs = !execFileFn
        ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(psScript, 'utf16le').toString('base64')]
        : ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript];
      await execFn(
        'powershell.exe',
        psArgs,
        {
          encoding: 'utf8',
          timeout: 8000,
          windowsHide: true,
          env: cleanChildEnv(resolvedEnv, { platform: 'win32' }),
        },
      );
    } catch {
      // Ignore shortcut auto-heal error in background tick
    }
  }

  async function tick() {
    lastTickAt = new Date().toISOString();
    prunePendingNavigateMap();
    await maybeAutoHealWindowsShortcuts();
    const config = readCfg();
    const server = await resolvePrimaryServer();
    if (server) {
      try {
        const summaries = await getTrajectoriesFn(server);
        const map = summaries && summaries.trajectorySummaries ? summaries.trajectorySummaries : {};
        for (const [cid, info] of Object.entries(map)) {
          if (info && info.status === 'CASCADE_RUN_STATUS_RUNNING') {
            addWatchedCid(cid);
            lastActiveCid = cid;
          }
        }
      } catch {
        // Ignore transient LS polling error
      }
    }

    for (const cid of Array.from(watchedCids)) {
      try {
        const snapshot = await tracker.getSessionSnapshot(cid, server);
        if (!snapshot || !snapshot.exists || snapshot.isSubagent) {
          if (snapshot && snapshot.isSubagent) watchedCids.delete(cid);
          continue;
        }
        const decision = stateMachine.evaluate(snapshot, config);
        if (decision && decision.phase === 'ready_to_handoff') {
          await executeHandoffForCid(cid, { manual: false });
        }
      } catch {
        // Isolate per-session error
      }
    }
  }

  async function syncCdp() {
    try {
      const scriptSource = fs.readFileSync(widgetPath, 'utf8');
      lastCdpSync = await syncCdpWidgets({
        activePortFile,
        homedir: explicitHome,
        ...(env !== undefined ? { env } : {}),
        scriptSource,
        widgetVersion: WIDGET_VERSION,
        bridgeUrl,
        apiToken,
        consoleUrl,
      });
      return lastCdpSync;
    } catch (err) {
      lastCdpSync = { ok: false, error: err instanceof Error ? err.message : String(err) };
      return lastCdpSync;
    }
  }

  await tick();
  await syncCdp();

  let pollTimer = null;
  let cdpTimer = null;
  if (!runOnce) {
    pollTimer = setInterval(() => {
      tick().catch(() => {});
    }, pollIntervalMs);
    cdpTimer = setInterval(() => {
      syncCdp().catch(() => {});
    }, cdpSyncIntervalMs);
    if (pollTimer.unref) pollTimer.unref();
    if (cdpTimer.unref) cdpTimer.unref();
  }

  async function stop() {
    if (pollTimer) clearInterval(pollTimer);
    if (cdpTimer) clearInterval(cdpTimer);
    if (typeof httpServer.closeAllConnections === 'function') {
      httpServer.closeAllConnections();
    }
    await new Promise((resolve) => httpServer.close(() => resolve()));
    try {
      const curPid = Number(fs.readFileSync(pidPath, 'utf8').trim());
      if (curPid === process.pid) fs.unlinkSync(pidPath);
    } catch {}
    try {
      const curBridge = JSON.parse(fs.readFileSync(bridgePath, 'utf8'));
      if (curBridge && curBridge.pid === process.pid) fs.unlinkSync(bridgePath);
    } catch {}
  }

  return {
    pid: process.pid,
    host: '127.0.0.1',
    port: serverPort,
    url: bridgeUrl,
    consoleUrl,
    token: apiToken,
    uiToken,
    dataDir: resolvedDataDir,
    bridgePath,
    pidPath,
    tick,
    syncCdp,
    stop,
  };
}
