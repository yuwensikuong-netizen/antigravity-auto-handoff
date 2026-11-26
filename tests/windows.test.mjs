import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  isHubTargetUrl,
  readArgvRemoteDebuggingPorts,
  resolveDevToolsActivePortPaths,
  selectHubTargets,
  stripJsoncComments,
} from '../src/daemon/cdp-client.mjs';
import {
  inspectLauncherEntry,
  isAllowedLoopbackOrigin,
  resolveAgentapiPath,
  runDoctorCheck,
  startAutoHandoffDaemon,
} from '../src/daemon/server.mjs';
import {
  cleanChildEnv,
  copyTextToClipboard,
  dispatchNewConversation,
  resolveAgentApiBin,
} from '../src/core/ls-client.mjs';
import { PS_LNK_HELPER_BLOCK } from '../src/core/win-shortcut.mjs';
import {
  buildWindowsVbsContent,
  detectNodeRuntime,
  inspectRunningAntigravityWithoutCdp,
  installWindowsEnvironment,
  patchJsoncRemoteDebuggingPort,
  uninstallWindowsEnvironment,
} from '../bin/agy-handoff.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

function makeTmpDir(prefix = 'agy-win-test-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return fs.realpathSync.native(dir);
  } catch {
    return dir;
  }
}

function runNodeScript(scriptPath, { input = '', env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const out = [];
    const err = [];
    child.stdout.on('data', (c) => out.push(c));
    child.stderr.on('data', (c) => err.push(c));
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({
        status: code,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
      });
    });
    if (input !== undefined && input !== null) {
      child.stdin.write(input);
    }
    child.stdin.end();
  });
}

// ============================================================================
// 1. cdp-client.mjs Windows & Workbench tests
// ============================================================================

test('cdp-client: resolveDevToolsActivePortPaths supports Stable & Insiders %APPDATA% on win32', () => {
  const paths = resolveDevToolsActivePortPaths({
    platform: 'win32',
    homedir: 'C:\\Users\\alice',
    env: { APPDATA: 'C:\\Users\\alice\\AppData\\Roaming' },
  });
  assert.deepEqual(paths, [
    'C:\\Users\\alice\\AppData\\Roaming\\Antigravity\\DevToolsActivePort',
    'C:\\Users\\alice\\AppData\\Roaming\\Antigravity - Insiders\\DevToolsActivePort',
  ]);
});

test('cdp-client: stripJsoncComments & readArgvRemoteDebuggingPorts parse JSONC comments and trailing commas', () => {
  const tmpHome = makeTmpDir('agy-argv-');
  try {
    const stableDir = path.join(tmpHome, '.antigravity');
    const insidersDir = path.join(tmpHome, '.antigravity-insiders');
    fs.mkdirSync(stableDir, { recursive: true });
    fs.mkdirSync(insidersDir, { recursive: true });

    const jsonc = [
      '// Antigravity launcher config',
      '{',
      '  /* keep URL strings intact: https://example.com//v1 */',
      '  "locale": "zh-cn",',
      '  "url": "https://example.com//keep",',
      '  "remote-debugging-port": 9222, // CDP port',
      '}',
      '',
    ].join('\r\n');
    fs.writeFileSync(path.join(stableDir, 'argv.json'), `\uFEFF${jsonc}`, 'utf8');
    fs.writeFileSync(
      path.join(insidersDir, 'argv.json'),
      '/* block comment */\n{\n  "remote-debugging-port": "9333",\n}\n',
      'utf8',
    );

    const stripped = stripJsoncComments(jsonc);
    assert.equal(JSON.parse(stripped).url, 'https://example.com//keep');

    const ports = readArgvRemoteDebuggingPorts({ homedir: tmpHome, env: {} });
    assert.deepEqual(ports, [9222, 9333]);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('cdp-client: isHubTargetUrl & selectHubTargets allow vscode-file:// Workbench URLs', () => {
  assert.equal(isHubTargetUrl('vscode-file://vscode-app/workbench.html'), true);
  assert.equal(isHubTargetUrl('https://evil.example/workbench.html'), false);

  const selected = selectHubTargets([
    {
      type: 'page',
      title: 'Antigravity',
      url: 'vscode-file://vscode-app/workbench.html',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/WB1',
    },
  ]);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].webSocketDebuggerUrl, 'ws://127.0.0.1:9222/devtools/page/WB1');
});

// ============================================================================
// 2. server.mjs Windows origin, launcher inspection & doctor tests
// ============================================================================

test('server: isAllowedLoopbackOrigin allows vscode-file://vscode-app and inspectLauncherEntry/runDoctorCheck support win32', async () => {
  assert.equal(isAllowedLoopbackOrigin('vscode-file://vscode-app'), true);
  assert.equal(isAllowedLoopbackOrigin('https://evil.example'), false);

  const tmpHome = makeTmpDir('agy-srv-win-');
  try {
    const agyDir = path.join(tmpHome, '.gemini', 'antigravity');
    const dataDir = path.join(agyDir, 'auto-handoff');
    fs.mkdirSync(path.join(agyDir, 'bin'), { recursive: true });
    fs.mkdirSync(path.join(tmpHome, '.antigravity'), { recursive: true });
    fs.writeFileSync(path.join(agyDir, 'bin', 'agentapi.bat'), '@echo off\r\n', 'utf8');
    fs.writeFileSync(
      path.join(tmpHome, '.antigravity', 'argv.json'),
      '// comment\r\n{\r\n  "remote-debugging-port": 9222\r\n}\r\n',
      'utf8',
    );

    const mockSpawnPs = () => ({
      status: 0,
      stdout: JSON.stringify([
        {
          path: 'C:\\Users\\alice\\Desktop\\Antigravity.lnk',
          target: 'C:\\Users\\alice\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe',
          arguments: '--remote-debugging-port=0',
          hasCdpFlag: true,
          hasProxy: false,
        },
      ]),
      stderr: '',
    });

    const entry = inspectLauncherEntry({
      platform: 'win32',
      homeDir: tmpHome,
      env: { USERPROFILE: tmpHome },
      spawnSyncFn: mockSpawnPs,
    });
    assert.equal(entry.ok, true);
    assert.equal(entry.hasCdpFlag, true);
    assert.match(entry.detail, /9222/);

    assert.equal(
      resolveAgentapiPath(agyDir, { platform: 'win32', homeDir: tmpHome, env: { USERPROFILE: tmpHome } }),
      path.join(agyDir, 'bin', 'agentapi.bat'),
    );

    const report = await runDoctorCheck({
      dataDir,
      geminiAntigravityDir: agyDir,
      activePortFile: path.join(tmpHome, 'missing-active-port'),
      platform: 'win32',
      homeDir: tmpHome,
      env: { USERPROFILE: tmpHome },
      spawnSyncFn: mockSpawnPs,
    });
    assert.equal(report.checks.node.ok, true);
    assert.equal(report.checks.agentapi.ok, true);
    assert.ok(report.checks.agentapi.path.endsWith('agentapi.bat'));
    assert.equal(report.checks.desktopEntry.ok, true);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

// ============================================================================
// 3. ls-client.mjs Windows clipboard, agentapi.bat & ELECTRON_RUN_AS_NODE
// ============================================================================

test('ls-client: copyTextToClipboard uses UTF-8 PowerShell Set-Clipboard and falls back to clip.exe on win32', async () => {
  const calls = [];
  const chineseText = '自动续接上下文：中文测试 🚀';

  const resPs = await copyTextToClipboard(
    chineseText,
    async (cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      return { stdout: '', stderr: '' };
    },
    { platform: 'win32' },
  );
  assert.equal(resPs.ok, true);
  assert.equal(resPs.cmd, 'powershell.exe');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.input, chineseText);
  assert.equal(calls[0].opts.windowsHide, true);
  assert.ok(calls[0].args.includes('-NoProfile'));
  assert.ok(calls[0].args.some((a) => a.includes('UTF8') && a.includes('Set-Clipboard')));

  // Fallback to clip.exe when powershell.exe fails
  const fallbackCalls = [];
  const resClip = await copyTextToClipboard(
    'fallback text',
    async (cmd, args, opts) => {
      fallbackCalls.push({ cmd, args, opts });
      if (cmd === 'powershell.exe') throw new Error('powershell blocked');
      return { stdout: '', stderr: '' };
    },
    { platform: 'win32' },
  );
  assert.equal(resClip.ok, true);
  assert.equal(resClip.cmd, 'clip.exe');
  assert.equal(fallbackCalls[1].cmd, 'clip.exe');
  assert.deepEqual(fallbackCalls[1].args, []);
});

test('ls-client: resolveAgentApiBin finds agentapi.bat and dispatchNewConversation Tier 2 uses cmd.exe /d /s /c & strips ELECTRON_RUN_AS_NODE', async () => {
  const tmpDir = makeTmpDir('agy-bat-');
  const prevElectron = process.env.ELECTRON_RUN_AS_NODE;
  process.env.ELECTRON_RUN_AS_NODE = '1';

  try {
    const binDir = path.join(tmpDir, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const batPath = path.join(binDir, 'agentapi.bat');
    fs.writeFileSync(batPath, '@echo off\r\n', 'utf8');

    const resolved = resolveAgentApiBin(undefined, tmpDir, { platform: 'win32' });
    assert.equal(resolved, batPath);

    const cleaned = cleanChildEnv({ PATH: 'C:\\Windows', ELECTRON_RUN_AS_NODE: '1', electron_run_as_node: '1' }, { platform: 'win32' });
    assert.equal('ELECTRON_RUN_AS_NODE' in cleaned, false);
    assert.equal('electron_run_as_node' in cleaned, false);

    const execCalls = [];
    const res = await dispatchNewConversation({
      server: null,
      title: 'Win Handoff',
      promptText: 'Continue on Windows',
      copyToClipboard: false,
      desktopNotify: false,
      geminiAntigravityDir: tmpDir,
      platform: 'win32',
      execFileFn: async (cmd, args, opts) => {
        execCalls.push({ cmd, args, opts });
        return { stdout: 'Created 11111111-2222-3333-4444-555555555555\r\n', stderr: '' };
      },
    });

    assert.equal(res.ok, true);
    assert.equal(res.tier, 'agentapi');
    assert.equal(res.newConversationId, '11111111-2222-3333-4444-555555555555');
    assert.equal(execCalls.length, 1);
    assert.equal(execCalls[0].cmd, 'cmd.exe');
    assert.deepEqual(execCalls[0].args.slice(0, 6), ['/d', '/s', '/c', 'call', batPath, 'new-conversation']);
    assert.equal(execCalls[0].opts.windowsHide, true);
    assert.equal(execCalls[0].opts.env.ELECTRON_RUN_AS_NODE, undefined);

    // Real agentapi.bat wrapping language_server.exe should unwrap directly to .exe (no cmd.exe),
    // allowing multi-line Markdown, shell metacharacters, and Chinese text safely.
    const fakeLsExe = path.join(tmpDir, 'Programs', 'antigravity', 'resources', 'bin', 'language_server.exe');
    fs.mkdirSync(path.dirname(fakeLsExe), { recursive: true });
    fs.writeFileSync(fakeLsExe, 'mock', 'utf8');
    fs.writeFileSync(batPath, `@echo off\r\n"${fakeLsExe}" agentapi %*\r\n`, 'utf8');

    const unwrapCalls = [];
    const multilinePrompt = '## 自动续接摘要\n\n- 命令: `echo a & b | c ^ %TEMP%`\n- 状态: "OK"';
    const resUnwrap = await dispatchNewConversation({
      server: null,
      title: 'Win Direct Exe Handoff',
      promptText: multilinePrompt,
      copyToClipboard: false,
      desktopNotify: false,
      geminiAntigravityDir: tmpDir,
      platform: 'win32',
      execFileFn: async (cmd, args, opts) => {
        unwrapCalls.push({ cmd, args, opts });
        return { stdout: 'Created 22222222-3333-4444-5555-666666666666\r\n', stderr: '' };
      },
    });
    assert.equal(resUnwrap.ok, true);
    assert.equal(resUnwrap.tier, 'agentapi');
    assert.equal(resUnwrap.newConversationId, '22222222-3333-4444-5555-666666666666');
    assert.equal(unwrapCalls.length, 1);
    assert.equal(unwrapCalls[0].cmd, fakeLsExe);
    assert.deepEqual(unwrapCalls[0].args.slice(0, 2), ['agentapi', 'new-conversation']);
    assert.ok(unwrapCalls[0].args.includes(multilinePrompt));
    assert.equal(unwrapCalls[0].opts.env.ELECTRON_RUN_AS_NODE, undefined);
  } finally {
    if (prevElectron === undefined) delete process.env.ELECTRON_RUN_AS_NODE;
    else process.env.ELECTRON_RUN_AS_NODE = prevElectron;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 4. plugin/stop-hook.mjs CRLF stdin + HTTP notifyStop test
// ============================================================================

test('plugin/stop-hook.mjs accepts CRLF JSON stdin, posts notifyStop, and outputs {}', async () => {
  const tmpHome = makeTmpDir('agy-hook-mjs-');
  const dataDir = path.join(tmpHome, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const hookMjs = path.join(PROJECT_ROOT, 'plugin', 'stop-hook.mjs');

  const emptyRes = await runNodeScript(hookMjs, {
    input: '',
    env: { ...process.env, AGY_HANDOFF_HOME: dataDir },
  });
  assert.equal(emptyRes.status, 0);
  assert.equal(emptyRes.stdout.trim(), '{}');

  const received = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      received.push({
        method: req.method,
        url: req.url,
        token: req.headers['x-handoff-token'],
        body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'),
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
  });

  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    fs.writeFileSync(
      path.join(dataDir, 'bridge.json'),
      JSON.stringify({ pid: process.pid, host: '127.0.0.1', port, token: 'win-hook-tok' }),
      'utf8',
    );

    const cid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const res = await runNodeScript(hookMjs, {
      input: `${JSON.stringify({ conversationId: cid, hookEventName: 'Stop' })}\r\n`,
      env: { ...process.env, AGY_HANDOFF_HOME: dataDir },
    });

    assert.equal(res.status, 0);
    assert.equal(res.stdout.trim(), '{}');
    assert.equal(received.length, 1);
    assert.equal(received[0].method, 'POST');
    assert.equal(received[0].url, '/api/action');
    assert.equal(received[0].token, 'win-hook-tok');
    assert.equal(received[0].body.action, 'notifyStop');
    assert.equal(received[0].body.conversationId, cid);
  } finally {
    server.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

// ============================================================================
// 5. bin/agy-handoff.mjs Windows helpers, installer & uninstaller tests
// ============================================================================

test('agy-handoff: detectNodeRuntime supports node.exe and Antigravity.exe ELECTRON_RUN_AS_NODE=1 fallback', () => {
  const tmpHome = makeTmpDir('agy-rt-');
  try {
    const localAppData = path.join(tmpHome, 'AppData', 'Local');
    const nodeExe = path.join(tmpHome, 'ProgramFiles', 'nodejs', 'node.exe');
    const agyExe = path.join(localAppData, 'Programs', 'antigravity', 'Antigravity.exe');
    fs.mkdirSync(path.dirname(nodeExe), { recursive: true });
    fs.mkdirSync(path.dirname(agyExe), { recursive: true });
    fs.writeFileSync(nodeExe, 'mock', 'utf8');
    fs.writeFileSync(agyExe, 'mock', 'utf8');

    // Case A: node.exe found via ProgramFiles
    const rtNode = detectNodeRuntime('', {
      platform: 'win32',
      homeDir: tmpHome,
      env: {
        USERPROFILE: tmpHome,
        ProgramFiles: path.join(tmpHome, 'ProgramFiles'),
        LOCALAPPDATA: localAppData,
      },
      spawnSyncFn: (cmd) => {
        if (cmd === 'where.exe') return { status: 1, stdout: '' };
        if (cmd === nodeExe) return { status: 0, stdout: '22.14.0\n' };
        return { status: 1, stdout: '' };
      },
    });
    assert.equal(rtNode.nodeBin, nodeExe);
    assert.equal(rtNode.useElectronRunAsNode, false);

    // Case B: No node.exe -> fallback to Antigravity.exe with ELECTRON_RUN_AS_NODE=1
    const probedEnvs = [];
    const rtElectron = detectNodeRuntime('', {
      platform: 'win32',
      homeDir: tmpHome,
      env: {
        USERPROFILE: tmpHome,
        ProgramFiles: path.join(tmpHome, 'MissingProgramFiles'),
        LOCALAPPDATA: localAppData,
      },
      spawnSyncFn: (cmd, _args, opts) => {
        if (cmd === 'where.exe') return { status: 1, stdout: '' };
        if (cmd === agyExe) {
          probedEnvs.push(opts?.env?.ELECTRON_RUN_AS_NODE);
          return { status: 0, stdout: '22.15.1\n' };
        }
        return { status: 1, stdout: '' };
      },
    });
    assert.equal(rtElectron.nodeBin, agyExe);
    assert.equal(rtElectron.useElectronRunAsNode, true);
    assert.deepEqual(probedEnvs, ['1']);

    // Case C: Running under Antigravity.exe (ELECTRON_RUN_AS_NODE=1) MUST still prefer standalone node.exe if present
    const rtPreferStandalone = detectNodeRuntime('', {
      platform: 'win32',
      homeDir: tmpHome,
      execPath: agyExe,
      env: {
        USERPROFILE: tmpHome,
        ProgramFiles: path.join(tmpHome, 'ProgramFiles'),
        LOCALAPPDATA: localAppData,
        ELECTRON_RUN_AS_NODE: '1',
      },
      spawnSyncFn: (cmd) => {
        if (cmd === 'where.exe') return { status: 1, stdout: '' };
        if (cmd === nodeExe || cmd === agyExe) return { status: 0, stdout: '22.14.0\n' };
        return { status: 1, stdout: '' };
      },
    });
    assert.equal(rtPreferStandalone.nodeBin, nodeExe);
    assert.equal(rtPreferStandalone.useElectronRunAsNode, false);

    // Case D: Antigravity - Insiders.exe (via fallback and via preferredBin / AGY_NODE_BIN) sets useElectronRunAsNode=true
    const insidersExe = path.join(localAppData, 'Programs', 'Antigravity - Insiders', 'Antigravity - Insiders.exe');
    fs.mkdirSync(path.dirname(insidersExe), { recursive: true });
    fs.writeFileSync(insidersExe, 'mock', 'utf8');

    const insidersEnvs = [];
    const rtInsidersFallback = detectNodeRuntime('', {
      platform: 'win32',
      homeDir: tmpHome,
      execPath: 'C:\\missing\\node.exe',
      env: {
        USERPROFILE: tmpHome,
        ProgramFiles: path.join(tmpHome, 'MissingProgramFiles'),
        LOCALAPPDATA: localAppData,
      },
      spawnSyncFn: (cmd, _args, opts) => {
        if (cmd === 'where.exe') return { status: 1, stdout: '' };
        if (cmd === insidersExe) {
          insidersEnvs.push(opts?.env?.ELECTRON_RUN_AS_NODE);
          return { status: 0, stdout: '24.22.0\n' };
        }
        return { status: 1, stdout: '' };
      },
    });
    assert.equal(rtInsidersFallback.nodeBin, insidersExe);
    assert.equal(rtInsidersFallback.useElectronRunAsNode, true);
    assert.deepEqual(insidersEnvs, ['1']);

    const rtInsidersPreferred = detectNodeRuntime(insidersExe, {
      platform: 'win32',
      homeDir: tmpHome,
      execPath: 'C:\\missing\\node.exe',
      env: { USERPROFILE: tmpHome, LOCALAPPDATA: localAppData },
      spawnSyncFn: (cmd, _args, opts) => {
        if (cmd === insidersExe && opts?.env?.ELECTRON_RUN_AS_NODE === '1') {
          return { status: 0, stdout: '24.22.0\n' };
        }
        return { status: 1, stdout: '' };
      },
    });
    assert.equal(rtInsidersPreferred.nodeBin, insidersExe);
    assert.equal(rtInsidersPreferred.useElectronRunAsNode, true);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('agy-handoff: patchJsoncRemoteDebuggingPort & buildWindowsVbsContent handle JSONC and hidden VBS', () => {
  const raw = [
    '// User settings',
    '{',
    '  /* enable GPU */',
    '  "enable-crash-reporter": true',
    '}',
    '',
  ].join('\r\n');
  const patched = patchJsoncRemoteDebuggingPort(raw, 9222);
  assert.equal(patched.changed, true);
  assert.match(patched.content, /\/\/ User settings/);
  assert.match(patched.content, /\/\* enable GPU \*\//);
  assert.equal(JSON.parse(stripJsoncComments(patched.content))['remote-debugging-port'], 9222);

  const unchanged = patchJsoncRemoteDebuggingPort(patched.content, 9222);
  assert.equal(unchanged.changed, false);
  assert.equal(unchanged.content, patched.content);

  const vbsNormal = buildWindowsVbsContent({
    mode: 'daemon',
    nodeBin: 'C:\\Program Files\\nodejs\\node.exe',
    cliEntryPath: 'C:\\repo\\bin\\agy-handoff.mjs',
    dataDir: 'C:\\Users\\alice\\.gemini\\antigravity\\auto-handoff',
    useElectronRunAsNode: false,
  });
  assert.ok(vbsNormal.includes('sh.Run cmd, 0, False'));
  assert.ok(vbsNormal.includes('env.Remove "ELECTRON_RUN_AS_NODE"'));
  assert.ok(vbsNormal.includes('\r\n'));

  const vbsElectron = buildWindowsVbsContent({
    mode: 'open-panel',
    nodeBin: 'C:\\Users\\alice\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe',
    cliEntryPath: 'C:\\repo\\bin\\agy-handoff.mjs',
    dataDir: 'C:\\Users\\alice\\.gemini\\antigravity\\auto-handoff',
    useElectronRunAsNode: true,
  });
  assert.ok(vbsElectron.includes('env("ELECTRON_RUN_AS_NODE") = "1"'));
  assert.ok(vbsElectron.includes('open-panel'));
  assert.ok(vbsElectron.includes('sh.Run cmd, 0, False'));
});

test('agy-handoff: installWindowsEnvironment & uninstallWindowsEnvironment handle normal and ELECTRON_RUN_AS_NODE variants cleanly', () => {
  const tmpHome = makeTmpDir('agy-win-install-');
  try {
    const localAppData = path.join(tmpHome, 'AppData', 'Local');
    const appData = path.join(tmpHome, 'AppData', 'Roaming');
    const nodeExe = path.join(tmpHome, 'ProgramFiles', 'nodejs', 'node.exe');
    const agyExe = path.join(localAppData, 'Programs', 'antigravity', 'Antigravity.exe');
    fs.mkdirSync(path.dirname(nodeExe), { recursive: true });
    fs.mkdirSync(path.dirname(agyExe), { recursive: true });
    fs.writeFileSync(nodeExe, 'mock', 'utf8');
    fs.writeFileSync(agyExe, 'mock', 'utf8');

    // Pre-existing JSONC argv.json to verify backup + comment preservation
    const argvPath = path.join(tmpHome, '.antigravity', 'argv.json');
    fs.mkdirSync(path.dirname(argvPath), { recursive: true });
    fs.writeFileSync(argvPath, '// header comment\r\n{\r\n  "locale": "zh-cn"\r\n}\r\n', 'utf8');

    // Pre-existing legacy Desktop shortcut must be cleaned up when withDesktopShortcut is false (default)
    const legacyDesktopLnk = path.join(tmpHome, 'Desktop', 'Antigravity 自动续接助手.lnk');
    fs.mkdirSync(path.dirname(legacyDesktopLnk), { recursive: true });
    fs.writeFileSync(legacyDesktopLnk, 'legacy-lnk', 'utf8');

    const spawnCalls = [];
    const env = {
      USERPROFILE: tmpHome,
      LOCALAPPDATA: localAppData,
      APPDATA: appData,
      ProgramFiles: path.join(tmpHome, 'ProgramFiles'),
    };
    const mockSpawn = (cmd, args, opts) => {
      spawnCalls.push({ cmd, args, opts });
      if (cmd === 'where.exe') return { status: 1, stdout: '' };
      if (cmd === nodeExe || cmd === agyExe) return { status: 0, stdout: '22.14.0\n' };
      if (cmd === 'schtasks.exe') return { status: 0, stdout: 'SUCCESS\n', stderr: '' };
      if (cmd === 'powershell.exe') {
        const script = args[args.length - 1] || '';
        if (script.includes('ConvertTo-Json') && script.includes('patched')) {
          return {
            status: 0,
            stdout: JSON.stringify({ patched: ['C:\\Users\\alice\\Desktop\\Antigravity.lnk'], alreadyEnabled: [] }),
            stderr: '',
          };
        }
        if (script.includes('ConvertTo-Json') && script.includes('startMenu')) {
          const createsDesktop = script.includes('$targets += (Join-Path $desktopDir');
          return {
            status: 0,
            stdout: JSON.stringify({
              desktop: createsDesktop ? legacyDesktopLnk : null,
              startMenu: path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Antigravity 自动续接助手.lnk'),
            }),
            stderr: '',
          };
        }
        return { status: 0, stdout: '', stderr: '' };
      }
      return { status: 0, stdout: '', stderr: '' };
    };

    // 1. Install with normal node.exe (default: no Desktop shortcut, cleans up legacy Desktop shortcut, creates Start Menu shortcut)
    const res1 = installWindowsEnvironment({
      homeDir: tmpHome,
      preferredNodeBin: nodeExe,
      env,
      spawnSyncFn: mockSpawn,
    });
    assert.equal(res1.ok, true);
    assert.equal(res1.useElectronRunAsNode, false);
    assert.equal(res1.autostartMethod, 'schtasks');
    assert.equal(res1.argvChanged, true);
    assert.equal(res1.desktopShortcutPath, null, 'default install must NOT create a Desktop shortcut');
    assert.equal(
      res1.startMenuShortcutPath,
      path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Antigravity 自动续接助手.lnk'),
    );
    assert.equal(fs.existsSync(legacyDesktopLnk), false, 'default install must remove pre-existing legacy Desktop shortcut');

    // Copied plugin (never symlink)
    assert.equal(fs.lstatSync(res1.pluginTargetDir).isSymbolicLink(), false);
    assert.ok(fs.existsSync(path.join(res1.pluginTargetDir, 'plugin.json')));
    assert.ok(fs.existsSync(path.join(res1.pluginTargetDir, 'stop-hook.mjs')));
    assert.ok(fs.existsSync(res1.stopHookCmdPath));
    const stopHookCmdRaw = fs.readFileSync(res1.stopHookCmdPath, 'utf8');
    assert.ok(stopHookCmdRaw.includes('\r\n'));
    assert.ok(stopHookCmdRaw.includes('chcp 65001 >nul 2>&1'));
    assert.equal(stopHookCmdRaw.includes('ELECTRON_RUN_AS_NODE=1'), false);

    const hooksJson = JSON.parse(fs.readFileSync(res1.hooksJsonPath, 'utf8'));
    const stopHook = hooksJson['auto-handoff-stop-notifier'].Stop[0];
    assert.match(stopHook.command, /^cmd\.exe \/d \/s \/c ""/);
    assert.equal(stopHook.timeout, 3);

    // agy-handoff.cmd (normal variant)
    const cliCmdRaw = fs.readFileSync(res1.cliCmdPath, 'utf8');
    assert.ok(cliCmdRaw.includes('\r\n'));
    assert.ok(cliCmdRaw.includes('chcp 65001 >nul 2>&1'));
    assert.equal(cliCmdRaw.includes('ELECTRON_RUN_AS_NODE=1'), false);
    assert.ok(cliCmdRaw.includes(nodeExe));

    // Isolated home MUST NEVER invoke [Environment]::GetFolderPath or match $isNamedLnk
    const psScripts = spawnCalls
      .filter((c) => c.cmd === 'powershell.exe')
      .map((c) => String(c.args[c.args.length - 1] || ''));
    assert.ok(psScripts.length >= 2);
    for (const ps of psScripts) {
      assert.equal(ps.includes('[Environment]::GetFolderPath'), false, 'isolated home must never query host shell folders');
      assert.ok(ps.includes('[Console]::OutputEncoding = [System.Text.Encoding]::UTF8'));
      assert.equal(ps.includes('$isNamedLnk'), false, 'shortcut patching must never use $isNamedLnk heuristic');
    }

    // UTF-16LE BOM .vbs files with 0, False
    const daemonVbsBuf = fs.readFileSync(res1.daemonVbsPath);
    assert.equal(daemonVbsBuf[0], 0xff);
    assert.equal(daemonVbsBuf[1], 0xfe);
    const daemonVbsText = daemonVbsBuf.subarray(2).toString('utf16le');
    assert.ok(daemonVbsText.includes('sh.Run cmd, 0, False'));

    // argv.json backup + preserved comment
    assert.ok(fs.existsSync(path.join(res1.dataDir, 'backups', 'argv.json.bak')));
    const patchedArgv = fs.readFileSync(res1.argvPath, 'utf8');
    assert.match(patchedArgv, /\/\/ header comment/);
    assert.equal(JSON.parse(stripJsoncComments(patchedArgv))['remote-debugging-port'], 9222);

    // 2. Re-install with Antigravity.exe (ELECTRON_RUN_AS_NODE=1 variant) and opt-in withDesktopShortcut: true
    const res2 = installWindowsEnvironment({
      homeDir: tmpHome,
      preferredNodeBin: agyExe,
      withDesktopShortcut: true,
      env,
      spawnSyncFn: mockSpawn,
    });
    assert.equal(res2.useElectronRunAsNode, true);
    assert.equal(res2.desktopShortcutPath, legacyDesktopLnk, 'opt-in withDesktopShortcut must create Desktop shortcut');
    assert.ok(fs.readFileSync(res2.cliCmdPath, 'utf8').includes('set "ELECTRON_RUN_AS_NODE=1"'));
    assert.ok(fs.readFileSync(res2.stopHookCmdPath, 'utf8').includes('set "ELECTRON_RUN_AS_NODE=1"'));
    const panelVbsText = fs.readFileSync(res2.panelVbsPath).subarray(2).toString('utf16le');
    assert.ok(panelVbsText.includes('env("ELECTRON_RUN_AS_NODE") = "1"'));

    // 3. Uninstall keeping config (must NOT query host GetFolderPath)
    const psCountBeforeUninstall = spawnCalls.filter((c) => c.cmd === 'powershell.exe').length;
    const uninstKeep = uninstallWindowsEnvironment({
      homeDir: tmpHome,
      purgeData: false,
      env,
      spawnSyncFn: mockSpawn,
    });
    assert.equal(uninstKeep.ok, true);
    const uninstallPsScripts = spawnCalls
      .slice(psCountBeforeUninstall)
      .filter((c) => c.cmd === 'powershell.exe')
      .map((c) => String(c.args[c.args.length - 1] || ''));
    for (const ps of uninstallPsScripts) {
      assert.equal(ps.includes('[Environment]::GetFolderPath'), false, 'isolated uninstall must never touch host Desktop/Programs');
    }
    assert.equal(fs.existsSync(res2.cliCmdPath), false);
    assert.equal(fs.existsSync(res2.pluginTargetDir), false);
    assert.equal(fs.existsSync(res2.daemonVbsPath), false);
    assert.equal(fs.existsSync(res2.panelVbsPath), false);
    assert.equal(fs.existsSync(path.join(res2.dataDir, 'config.json')), true);
    assert.ok(spawnCalls.some((c) => c.cmd === 'schtasks.exe' && c.args.includes('/Delete')));
    assert.ok(spawnCalls.some((c) => c.cmd === 'reg.exe' && c.args.includes('delete')));

    // 4. Uninstall with purgeData: true
    const uninstPurge = uninstallWindowsEnvironment({
      homeDir: tmpHome,
      purgeData: true,
      env,
      spawnSyncFn: mockSpawn,
    });
    assert.equal(uninstPurge.purgedData, true);
    assert.equal(fs.existsSync(res2.dataDir), false);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

// ============================================================================
// 6. Static encoding, line-ending & brace balance checks for Windows assets
// ============================================================================

function assertAllCrlf(buf, fileLabel) {
  let hasCrlf = false;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0x0a) {
      assert.equal(i > 0 && buf[i - 1] === 0x0d, true, `${fileLabel} contains bare LF without CR at byte ${i}`);
      hasCrlf = true;
    }
  }
  assert.equal(hasCrlf, true, `${fileLabel} must use CRLF line endings`);
}

test('Windows launcher, stop-hook.cmd, and PowerShell scripts enforce strict ASCII/BOM/CRLF encoding', () => {
  // 1. 点我一键启动或设置.bat -> pure ASCII + CRLF
  const batBuf = fs.readFileSync(path.join(PROJECT_ROOT, '点我一键启动或设置.bat'));
  for (let i = 0; i < batBuf.length; i++) {
    assert.ok(batBuf[i] <= 0x7f, `点我一键启动或设置.bat contains non-ASCII byte 0x${batBuf[i].toString(16)} at ${i}`);
  }
  assertAllCrlf(batBuf, '点我一键启动或设置.bat');

  // 2. plugin/stop-hook.cmd -> CRLF
  const hookCmdBuf = fs.readFileSync(path.join(PROJECT_ROOT, 'plugin', 'stop-hook.cmd'));
  assertAllCrlf(hookCmdBuf, 'plugin/stop-hook.cmd');

  // 3. scripts/install-windows.ps1 & scripts/uninstall-windows.ps1 -> UTF-8 BOM + CRLF + balanced {}
  for (const rel of ['scripts/install-windows.ps1', 'scripts/uninstall-windows.ps1']) {
    const psBuf = fs.readFileSync(path.join(PROJECT_ROOT, rel));
    assert.equal(psBuf[0], 0xef, `${rel} must start with UTF-8 BOM 0xEF`);
    assert.equal(psBuf[1], 0xbb, `${rel} must start with UTF-8 BOM 0xBB`);
    assert.equal(psBuf[2], 0xbf, `${rel} must start with UTF-8 BOM 0xBF`);
    assertAllCrlf(psBuf, rel);

    const text = psBuf.subarray(3).toString('utf8');
    let depth = 0;
    for (const ch of text) {
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      assert.ok(depth >= 0, `${rel} has unmatched closing brace`);
    }
    assert.equal(depth, 0, `${rel} has unclosed curly braces`);
  }
});

// ============================================================================
// 7. Live Windows isolated integration tests (Chinese + space paths, PS 5.1)
// ============================================================================

test('agy-handoff: TaskBar shortcut path inclusion, skippedWrappers parsing, and inspectRunningAntigravityWithoutCdp', () => {
  const tmpHome = makeTmpDir('agy-taskbar-unit-');
  try {
    const localAppData = path.join(tmpHome, 'AppData', 'Local');
    const appData = path.join(tmpHome, 'AppData', 'Roaming');
    const nodeExe = path.join(tmpHome, 'ProgramFiles', 'nodejs', 'node.exe');
    fs.mkdirSync(path.dirname(nodeExe), { recursive: true });
    fs.writeFileSync(nodeExe, 'mock', 'utf8');

    const psScripts = [];
    const mockSpawn = (cmd, args) => {
      if (cmd === 'where.exe') return { status: 1, stdout: '' };
      if (cmd === nodeExe) return { status: 0, stdout: '24.22.3\n' };
      if (cmd === 'powershell.exe') {
        const script = String(args[args.length - 1] || '');
        psScripts.push(script);
        if (script.includes('skippedWrappers') && script.includes('ConvertTo-Json')) {
          return {
            status: 0,
            stdout: JSON.stringify({
              patched: ['C:\\Users\\demo\\AppData\\Roaming\\Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar\\Antigravity.lnk'],
              alreadyEnabled: [],
              skippedWrappers: [
                {
                  path: 'C:\\Users\\demo\\Desktop\\Antigravity.lnk',
                  target: 'C:\\Windows\\System32\\wscript.exe',
                  arguments: '"C:\\Users\\demo\\launch-hidden.vbs"',
                },
              ],
            }),
            stderr: '',
          };
        }
      }
      return { status: 0, stdout: '', stderr: '' };
    };

    const res = installWindowsEnvironment({
      homeDir: tmpHome,
      preferredNodeBin: nodeExe,
      noAutostart: true,
      env: {
        USERPROFILE: tmpHome,
        LOCALAPPDATA: localAppData,
        APPDATA: appData,
        ProgramFiles: path.join(tmpHome, 'ProgramFiles'),
      },
      spawnSyncFn: mockSpawn,
    });
    assert.equal(res.ok, true);
    assert.ok(
      psScripts.some((s) => s.includes('Quick Launch') && s.includes('User Pinned') && s.includes('TaskBar')),
      'Windows .lnk scan script must include User Pinned\\TaskBar directory',
    );
    assert.equal(res.lnkResult.patched.length, 1);
    assert.equal(res.lnkResult.skippedWrappers.length, 1);
    assert.equal(res.lnkResult.skippedWrappers[0].target, 'C:\\Windows\\System32\\wscript.exe');

    // inspectRunningAntigravityWithoutCdp parses running main processes cleanly
    const procRes = inspectRunningAntigravityWithoutCdp({
      platform: 'win32',
      isIsolated: false,
      spawnSyncFn: (_cmd, args) => {
        const script = String(args[args.length - 1] || '');
        assert.ok(script.includes('Win32_Process'));
        assert.ok(script.includes('--type='));
        assert.ok(script.includes('agy-handoff'));
        return {
          status: 0,
          stdout: JSON.stringify({
            runningWithoutCdp: [{ pid: 15344, name: 'Antigravity.exe', commandLine: 'C:\\Antigravity.exe' }],
            runningWithCdp: [],
          }),
          stderr: '',
        };
      },
    });
    assert.equal(procRes.checked, true);
    assert.equal(procRes.runningWithoutCdp.length, 1);
    assert.equal(procRes.runningWithoutCdp[0].pid, 15344);
    assert.equal(procRes.runningWithCdp.length, 0);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('win32 live isolated: .lnk patching skips wscript.exe wrapper (reporting skippedWrappers) and patches Desktop & TaskBar direct Antigravity executables', { skip: process.platform !== 'win32' }, () => {
  const tmpHome = makeTmpDir('agy 测试 快捷方式-');
  try {
    const desktopDir = path.join(tmpHome, 'Desktop');
    const taskbarDir = path.join(
      tmpHome,
      'AppData',
      'Roaming',
      'Microsoft',
      'Internet Explorer',
      'Quick Launch',
      'User Pinned',
      'TaskBar',
    );
    fs.mkdirSync(desktopDir, { recursive: true });
    fs.mkdirSync(taskbarDir, { recursive: true });
    const wscriptLnk = path.join(desktopDir, 'Antigravity.lnk');
    const directLnk = path.join(desktopDir, 'Antigravity Direct.lnk');
    const insidersLnk = path.join(desktopDir, 'Antigravity - Insiders.lnk');
    const taskbarLnk = path.join(taskbarDir, 'Antigravity.lnk');

    const escPs = (s) => s.replace(/'/g, "''");
    const setupPs = [
      '$ErrorActionPreference = "Stop";',
      'try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {};',
      PS_LNK_HELPER_BLOCK,
      `[AgyHandoffWin.LnkHelper]::CreateLnk('${escPs(wscriptLnk)}', 'C:\\Windows\\System32\\wscript.exe', '"C:\\Users\\demo\\.gemini\\antigravity\\scratch\\launch-hidden.vbs"', '', '', 'C:\\Users\\demo\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe', 0);`,
      `[AgyHandoffWin.LnkHelper]::CreateLnk('${escPs(directLnk)}', 'C:\\Users\\demo\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe', '--proxy-server=http://127.0.0.1:7890', '', '', '', 0);`,
      `[AgyHandoffWin.LnkHelper]::CreateLnk('${escPs(insidersLnk)}', 'C:\\Users\\demo\\AppData\\Local\\Programs\\Antigravity - Insiders\\Antigravity - Insiders.exe', '', '', '', '', 0);`,
      `[AgyHandoffWin.LnkHelper]::CreateLnk('${escPs(taskbarLnk)}', 'C:\\Users\\demo\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe', '', '', '', '', 0);`,
    ].join('\n');
    const setupPsEncoded = Buffer.from(setupPs, 'utf16le').toString('base64');
    const mkRes = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', setupPsEncoded], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15000,
    });
    assert.equal(mkRes.status, 0, mkRes.stderr);

    const res = installWindowsEnvironment({
      homeDir: tmpHome,
      preferredNodeBin: process.execPath,
      noLnk: false,
      noAutostart: true,
    });
    assert.equal(res.ok, true);
    assert.equal(res.lnkResult.skipped, false);
    assert.equal(res.lnkResult.patched.length, 3, `Expected 3 direct exe shortcuts (2 desktop + 1 taskbar) patched, got: ${JSON.stringify(res.lnkResult)}`);
    assert.ok(res.lnkResult.patched.includes(directLnk), `UTF-8 path mismatch: ${JSON.stringify(res.lnkResult.patched)}`);
    assert.ok(res.lnkResult.patched.includes(insidersLnk));
    assert.ok(res.lnkResult.patched.includes(taskbarLnk), `TaskBar shortcut must be patched: ${JSON.stringify(res.lnkResult.patched)}`);
    assert.equal(res.lnkResult.patched.includes(wscriptLnk), false);
    assert.equal(res.lnkResult.skippedWrappers.length, 1, `Expected 1 skipped wrapper, got: ${JSON.stringify(res.lnkResult)}`);
    assert.equal(res.lnkResult.skippedWrappers[0].path, wscriptLnk);
    assert.match(res.lnkResult.skippedWrappers[0].target, /wscript\.exe$/i);

    // Read back all 4 shortcuts to verify exact arguments
    const readPs = [
      '$ErrorActionPreference = "Stop";',
      'try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {};',
      PS_LNK_HELPER_BLOCK,
      `$r = @{`,
      `  wscript = [AgyHandoffWin.LnkHelper]::ReadLnk('${escPs(wscriptLnk)}')[1];`,
      `  direct = [AgyHandoffWin.LnkHelper]::ReadLnk('${escPs(directLnk)}')[1];`,
      `  insiders = [AgyHandoffWin.LnkHelper]::ReadLnk('${escPs(insidersLnk)}')[1];`,
      `  taskbar = [AgyHandoffWin.LnkHelper]::ReadLnk('${escPs(taskbarLnk)}')[1];`,
      `};`,
      '$r | ConvertTo-Json -Compress;',
    ].join('\n');
    const readPsEncoded = Buffer.from(readPs, 'utf16le').toString('base64');
    const readRes = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', readPsEncoded], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15000,
    });
    assert.equal(readRes.status, 0, readRes.stderr);
    const argsMap = JSON.parse(readRes.stdout.trim());
    assert.equal(argsMap.wscript.includes('--remote-debugging-port'), false, 'wscript.exe wrapper shortcut MUST NOT be mutated');
    assert.equal(argsMap.direct, '--proxy-server=http://127.0.0.1:7890 --remote-debugging-port=0');
    assert.equal(argsMap.insiders, '--remote-debugging-port=0');
    assert.equal(argsMap.taskbar, '--remote-debugging-port=0');

    // Second run is idempotent (all 3 direct shortcuts reported in alreadyEnabled, wrapper still reported)
    const res2 = installWindowsEnvironment({
      homeDir: tmpHome,
      preferredNodeBin: process.execPath,
      noLnk: false,
      noAutostart: true,
    });
    assert.equal(res2.lnkResult.patched.length, 0);
    assert.equal(res2.lnkResult.alreadyEnabled.length, 3);
    assert.equal(res2.lnkResult.skippedWrappers.length, 1);

    // CLI install output must surface clear warning for skipped wrapper shortcut
    const cliPath = path.join(PROJECT_ROOT, 'bin', 'agy-handoff.mjs');
    const cliInstallRes = spawnSync(
      process.execPath,
      [cliPath, 'install', '--home', tmpHome, '--no-autostart', '--node-bin', process.execPath],
      { encoding: 'utf8', windowsHide: true, timeout: 15000 },
    );
    assert.equal(cliInstallRes.status, 0, cliInstallRes.stderr);
    assert.match(cliInstallRes.stdout, /包装型 Antigravity 快捷方式/);
    assert.match(cliInstallRes.stdout, /argv\.json/);
    assert.match(cliInstallRes.stdout, /--remote-debugging-port=0/);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('win32 live isolated: install-windows.ps1, agy-handoff.cmd, stop-hook.cmd, UTF-16LE VBS & uninstall-windows.ps1 work in Chinese + space HomeDir', { skip: process.platform !== 'win32' }, async () => {
  const tmpHome = makeTmpDir('agy 中文 空间-');
  const installPs1 = path.join(PROJECT_ROOT, 'scripts', 'install-windows.ps1');
  const uninstallPs1 = path.join(PROJECT_ROOT, 'scripts', 'uninstall-windows.ps1');
  const expectedDataDir = path.join(tmpHome, '.gemini', 'antigravity', 'auto-handoff');
  const cliCmd = path.join(tmpHome, '.local', 'bin', 'agy-handoff.cmd');
  const pluginDir = path.join(tmpHome, '.gemini', 'config', 'plugins', 'antigravity-auto-handoff');
  const hooksJsonPath = path.join(pluginDir, 'hooks.json');

  const received = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      received.push({
        method: req.method,
        url: req.url,
        token: req.headers['x-handoff-token'],
        body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'),
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
  });

  try {
    // 1. Run install-windows.ps1 under Windows PowerShell 5.1 with isolated Chinese+space HomeDir
    //    (pass -NodeBin process.execPath so zero-Node Antigravity.exe ELECTRON_RUN_AS_NODE=1 path is exercised in PS 5.1 too)
    const instRes = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', installPs1, '-NoAutostart', '-HomeDir', tmpHome, '-NodeBin', process.execPath],
      { encoding: 'utf8', windowsHide: true, timeout: 30000 },
    );
    assert.equal(instRes.status, 0, `install-windows.ps1 failed:\nSTDOUT:\n${instRes.stdout}\nSTDERR:\n${instRes.stderr}`);
    assert.ok(fs.existsSync(cliCmd), 'agy-handoff.cmd must be created');
    assert.ok(fs.existsSync(hooksJsonPath), 'hooks.json must be created');
    const isRunningElectron = Boolean(process.versions?.electron || process.env.ELECTRON_RUN_AS_NODE === '1');
    if (isRunningElectron) {
      assert.ok(
        fs.readFileSync(cliCmd, 'utf8').includes('set "ELECTRON_RUN_AS_NODE=1"'),
        'PS 5.1 Test-NodeRuntime must accept Antigravity.exe with ELECTRON_RUN_AS_NODE=1',
      );
    }

    // 2. Run generated agy-handoff.cmd --version, status --json, doctor --json
    const pkgVersion = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8')).version;
    const verRes = spawnSync('cmd.exe', [`/d /s /c ""${cliCmd}" --version"`], {
      encoding: 'utf8',
      windowsHide: true,
      windowsVerbatimArguments: true,
      timeout: 15000,
    });
    assert.equal(verRes.status, 0, `agy-handoff.cmd --version failed: ${verRes.stderr}`);
    assert.equal(verRes.stdout.trim(), pkgVersion);

    const statusRes = spawnSync('cmd.exe', [`/d /s /c ""${cliCmd}" status --json --home "${tmpHome}""`], {
      encoding: 'utf8',
      windowsHide: true,
      windowsVerbatimArguments: true,
      timeout: 15000,
    });
    assert.equal(statusRes.status, 0, `agy-handoff.cmd status failed: ${statusRes.stderr}`);
    const statusJson = JSON.parse(statusRes.stdout);
    assert.equal(statusJson.ok, true);
    assert.equal(statusJson.daemon.dataDir, expectedDataDir);

    const doctorRes = spawnSync('cmd.exe', [`/d /s /c ""${cliCmd}" doctor --json --home "${tmpHome}""`], {
      encoding: 'utf8',
      windowsHide: true,
      windowsVerbatimArguments: true,
      timeout: 15000,
    });
    assert.equal(doctorRes.status, 0, `agy-handoff.cmd doctor failed: ${doctorRes.stderr}`);
    const doctorJson = JSON.parse(doctorRes.stdout);
    assert.equal(doctorJson.checks.node.ok, true);

    // 3. Run deployed stop-hook.cmd exactly via hooks.json command with CRLF JSON stdin
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    fs.writeFileSync(
      path.join(expectedDataDir, 'bridge.json'),
      JSON.stringify({ pid: process.pid, host: '127.0.0.1', port, token: 'zh-space-tok' }),
      'utf8',
    );

    const hooksJson = JSON.parse(fs.readFileSync(hooksJsonPath, 'utf8'));
    const hookCmd = hooksJson['auto-handoff-stop-notifier'].Stop[0].command;
    const cid = '12345678-1234-1234-1234-123456789abc';
    const hookArgsStr = hookCmd.replace(/^cmd\.exe\s+/i, '');
    const hookRes = await new Promise((resolve, reject) => {
      const child = spawn('cmd.exe', [hookArgsStr], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        windowsVerbatimArguments: true,
      });
      const out = [];
      const err = [];
      child.stdout.on('data', (c) => out.push(c));
      child.stderr.on('data', (c) => err.push(c));
      child.on('error', reject);
      child.on('close', (code) => {
        resolve({
          status: code,
          stdout: Buffer.concat(out).toString('utf8'),
          stderr: Buffer.concat(err).toString('utf8'),
        });
      });
      child.stdin.write(`${JSON.stringify({ conversationId: cid, hookEventName: 'Stop' })}\r\n`);
      child.stdin.end();
    });
    assert.equal(hookRes.status, 0, hookRes.stderr);
    assert.equal(hookRes.stdout.trim(), '{}', `stop-hook.cmd must emit strictly {}, got: ${JSON.stringify(hookRes.stdout)}`);
    assert.equal(received.length, 1, 'stop-hook.cmd must deliver notifyStop to mock bridge');
    assert.equal(received[0].token, 'zh-space-tok');
    assert.equal(received[0].body.action, 'notifyStop');
    assert.equal(received[0].body.conversationId, cid);

    // 4. Verify UTF-16LE BOM VBS generated by buildWindowsVbsContent executes cleanly via wscript.exe
    const markerFile = path.join(tmpHome, 'vbs-marker.txt');
    const probeScript = path.join(tmpHome, 'vbs-probe.mjs');
    fs.writeFileSync(
      probeScript,
      `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(markerFile)}, process.env.AGY_HANDOFF_HOME || '', 'utf8');\n`,
      'utf8',
    );
    const testVbsPath = path.join(tmpHome, '测试 启动.vbs');
    const vbsContent = buildWindowsVbsContent({
      mode: 'daemon',
      nodeBin: process.execPath,
      cliEntryPath: probeScript,
      dataDir: expectedDataDir,
      useElectronRunAsNode: Boolean(process.versions?.electron || process.env.ELECTRON_RUN_AS_NODE === '1'),
    });
    fs.writeFileSync(testVbsPath, Buffer.from(`\uFEFF${vbsContent}`, 'utf16le'));
    const vbsRes = spawnSync('wscript.exe', ['//B', '//Nologo', testVbsPath], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 8000,
    });
    assert.equal(vbsRes.status, 0, `wscript.exe failed: ${vbsRes.stderr}`);
    const deadline = Date.now() + 8000;
    while (!fs.existsSync(markerFile) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(fs.existsSync(markerFile), true, 'UTF-16LE VBS did not launch hidden child script');
    assert.equal(fs.readFileSync(markerFile, 'utf8'), expectedDataDir);

    // 5. Uninstall with -PurgeData -Yes under PS 5.1 (also testing AGY_NODE_BIN=Antigravity.exe)
    const uninstRes = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', uninstallPs1, '-NoAutostart', '-PurgeData', '-Yes', '-HomeDir', tmpHome],
      {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 30000,
        env: { ...process.env, AGY_NODE_BIN: process.execPath },
      },
    );
    assert.equal(uninstRes.status, 0, `uninstall-windows.ps1 failed:\nSTDOUT:\n${uninstRes.stdout}\nSTDERR:\n${uninstRes.stderr}`);
    assert.equal(fs.existsSync(cliCmd), false, 'agy-handoff.cmd must be removed');
    assert.equal(fs.existsSync(pluginDir), false, 'plugin dir must be removed');
    assert.equal(fs.existsSync(expectedDataDir), false, 'dataDir must be purged');
  } finally {
    server.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('win32 live isolated: piped install-windows.ps1 -NoAutostart -OpenPanel completes <15s without pipe hang and cleans up test daemon', { skip: process.platform !== 'win32' }, async () => {
  const tmpHome = makeTmpDir('agy 管道 测试-');
  const installPs1 = path.join(PROJECT_ROOT, 'scripts', 'install-windows.ps1');
  const uninstallPs1 = path.join(PROJECT_ROOT, 'scripts', 'uninstall-windows.ps1');
  const dataDir = path.join(tmpHome, '.gemini', 'antigravity', 'auto-handoff');
  const bridgePath = path.join(dataDir, 'bridge.json');
  let startedDaemonPid = 0;

  try {
    const escPs = (s) => String(s).replace(/'/g, "''");
    const outerPs = [
      'try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {};',
      `$out = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File '${escPs(installPs1)}' -NoAutostart -OpenPanel -HomeDir '${escPs(tmpHome)}' -NodeBin '${escPs(process.execPath)}' 2>&1 | Out-String);`,
      '$code = $LASTEXITCODE;',
      'Write-Output $out;',
      'exit $code;',
    ].join('\n');
    const encodedCmd = Buffer.from(outerPs, 'utf16le').toString('base64');

    const startedAt = Date.now();
    const pipeRes = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedCmd],
      {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 15000,
        env: { ...process.env, AGY_HANDOFF_NO_OPEN: '1' },
      },
    );
    const elapsedMs = Date.now() - startedAt;

    assert.equal(pipeRes.error, undefined, `Piped install-windows.ps1 -OpenPanel timed out or errored after ${elapsedMs}ms: ${pipeRes.error}`);
    assert.equal(pipeRes.status, 0, `Piped install-windows.ps1 -OpenPanel failed (${elapsedMs}ms):\nSTDOUT:\n${pipeRes.stdout}\nSTDERR:\n${pipeRes.stderr}`);
    assert.ok(elapsedMs < 15000, `Expected completion <15s, took ${elapsedMs}ms`);
    assert.match(pipeRes.stdout, /守护进程在线/);
    assert.match(pipeRes.stdout, /安装与配置已完成/);
    assert.ok(fs.existsSync(bridgePath), 'bridge.json must be created by detached daemon');

    const bridge = JSON.parse(fs.readFileSync(bridgePath, 'utf8'));
    startedDaemonPid = Number(bridge.pid) || 0;
    assert.ok(startedDaemonPid > 0, `Invalid daemon pid in bridge.json: ${JSON.stringify(bridge)}`);

    // Verify the detached daemon actually serves /api/status
    const statusOk = await new Promise((resolve) => {
      const req = http.request(
        {
          host: bridge.host || '127.0.0.1',
          port: bridge.port,
          path: '/api/status',
          method: 'GET',
          headers: {
            'X-Handoff-Token': bridge.token,
            Origin: `http://127.0.0.1:${bridge.port}`,
          },
          timeout: 2000,
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode === 200));
        },
      );
      req.on('error', () => resolve(false));
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
      req.end();
    });
    assert.equal(statusOk, true, 'Detached daemon launched under piped -OpenPanel must respond HTTP 200 on /api/status');

    // Cleanly uninstall and verify the test daemon PID is terminated
    const uninstRes = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', uninstallPs1, '-NoAutostart', '-PurgeData', '-Yes', '-HomeDir', tmpHome],
      {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 20000,
        env: { ...process.env, AGY_NODE_BIN: process.execPath },
      },
    );
    assert.equal(uninstRes.status, 0, `Cleanup uninstall failed:\n${uninstRes.stdout}\n${uninstRes.stderr}`);
    assert.equal(fs.existsSync(dataDir), false, 'Isolated dataDir must be purged');

    // Wait briefly for OS process table cleanup and verify test daemon PID exited
    let alive = true;
    const stopDeadline = Date.now() + 3000;
    while (Date.now() < stopDeadline) {
      try {
        process.kill(startedDaemonPid, 0);
        await new Promise((r) => setTimeout(r, 100));
      } catch {
        alive = false;
        break;
      }
    }
    assert.equal(alive, false, `Test daemon PID ${startedDaemonPid} should be terminated after uninstall`);
    startedDaemonPid = 0;
  } finally {
    if (startedDaemonPid > 0) {
      try {
        spawnSync('taskkill.exe', ['/PID', String(startedDaemonPid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      } catch {}
    }
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('server: /api/action triggerNow respects quiet E2E overrides (desktopNotify/copyToClipboard)', async () => {
  const tmpHome = makeTmpDir('agy-quiet-override-');
  const dataDir = path.join(tmpHome, 'data');
  const agyDir = path.join(tmpHome, 'agy');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(agyDir, { recursive: true });

  const dispatchCalls = [];
  const daemon = await startAutoHandoffDaemon({
    dataDir,
    geminiAntigravityDir: agyDir,
    homeDir: tmpHome,
    env: {},
    activePortFile: path.join(tmpHome, 'missing-active-port'),
    runOnce: true,
    coreDeps: {
      discoverLanguageServers: () => [],
      getTrajectorySummaries: async () => ({ trajectorySummaries: {} }),
      contextTracker: {
        getSessionSnapshot: async (cid) => ({
          exists: true,
          conversationId: cid,
          title: 'Quiet E2E Override Test',
          projectId: '',
          model: 'gemini-4-hydrogen-high',
          workspacePaths: [],
          percent: 50,
          usedTokens: 50000,
          maxTokens: 100000,
          isSubagent: false,
        }),
      },
      buildHandoffPackage: () => ({
        promptText: '# handoff',
        archivePath: path.join(dataDir, 'handoffs', 'a.md'),
        summary: { modifiedFiles: [] },
      }),
      dispatchNewConversation: async (opts) => {
        dispatchCalls.push({
          copyToClipboard: opts.copyToClipboard,
          desktopNotify: opts.desktopNotify,
        });
        return { ok: true, tier: 'agentapi', newConversationId: '22222222-3333-4444-5555-666666666666' };
      },
    },
  });

  try {
    const cid = '11111111-2222-3333-4444-555555555555';
    const resPayload = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: daemon.host,
          port: daemon.port,
          path: '/api/action',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Handoff-Token': daemon.token,
            Origin: daemon.url,
          },
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
        },
      );
      req.on('error', reject);
      req.write(JSON.stringify({ action: 'triggerNow', conversationId: cid, desktopNotify: false, copyToClipboard: false }));
      req.end();
    });
    assert.equal(resPayload.ok, true);
    assert.equal(dispatchCalls.length, 1);
    assert.deepEqual(dispatchCalls[0], { copyToClipboard: false, desktopNotify: false });
  } finally {
    await daemon.stop();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
