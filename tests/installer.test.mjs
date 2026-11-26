import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const NODE_BIN = process.execPath;

function runAsync(cmd, args, { input = null, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    const outChunks = [];
    const errChunks = [];
    child.stdout.on('data', (c) => outChunks.push(c));
    child.stderr.on('data', (c) => errChunks.push(c));
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({
        status: code,
        stdout: Buffer.concat(outChunks).toString('utf8'),
        stderr: Buffer.concat(errChunks).toString('utf8'),
      });
    });
    if (input !== null && input !== undefined) {
      child.stdin.write(input);
    }
    child.stdin.end();
  });
}

function makeTempHome() {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-handoff-installer-test-'));
  fs.mkdirSync(path.join(tmpHome, '.local', 'share', 'applications'), { recursive: true });
  fs.mkdirSync(path.join(tmpHome, '.config', 'systemd', 'user'), { recursive: true });
  fs.mkdirSync(path.join(tmpHome, '桌面'), { recursive: true });
  return tmpHome;
}

function makeIsolatedEnv(tmpHome, extra = {}) {
  const dataDir = path.join(tmpHome, '.gemini', 'antigravity', 'auto-handoff');
  return {
    ...process.env,
    HOME: tmpHome,
    AGY_NODE_BIN: NODE_BIN,
    AGY_HANDOFF_HOME: dataDir,
    AGY_GEMINI_DIR: path.join(tmpHome, '.gemini', 'antigravity'),
    AGY_HANDOFF_SKIP_REPO_DESKTOP: '1',
    AGY_HANDOFF_NO_OPEN: '1',
    ...extra,
  };
}

test('plugin manifest and hooks.json strictly enforce Prefix Cache safety (Stop hook only)', () => {
  const pluginJsonPath = path.join(PROJECT_ROOT, 'plugin', 'plugin.json');
  const hooksJsonPath = path.join(PROJECT_ROOT, 'plugin', 'hooks.json');
  const stopHookPath = path.join(PROJECT_ROOT, 'plugin', 'stop-hook.sh');

  const pluginJson = JSON.parse(fs.readFileSync(pluginJsonPath, 'utf8'));
  assert.equal(pluginJson.name, 'antigravity-auto-handoff');

  const hooksJson = JSON.parse(fs.readFileSync(hooksJsonPath, 'utf8'));
  const hookKeys = Object.keys(hooksJson);
  assert.ok(hookKeys.length >= 1);

  const forbiddenEvents = ['PreInvocation', 'PostInvocation', 'SessionStart', 'PreToolUse', 'PostToolUse'];
  for (const key of hookKeys) {
    const spec = hooksJson[key];
    for (const evt of forbiddenEvents) {
      assert.equal(spec[evt], undefined, `禁止注册会污染缓存或阻塞工具的 Hook 事件: ${evt}`);
    }
    assert.ok(Array.isArray(spec.Stop) && spec.Stop.length === 1, '必须仅注册 Stop Hook');
    assert.equal(spec.Stop[0].command, './stop-hook.sh');
  }

  const stopHookRaw = fs.readFileSync(stopHookPath, 'utf8');
  assert.ok(!stopHookRaw.includes('systemMessage'), 'stop-hook.sh 禁止包含 systemMessage');
  assert.ok(!stopHookRaw.includes('"continue"'), 'stop-hook.sh 禁止输出 decision:continue');
});

test('stop-hook.sh always returns {} cleanly and notifies bridge when active', { skip: process.platform === 'win32' }, async () => {
  const tmpHome = makeTempHome();
  try {
    const stopHookPath = path.join(PROJECT_ROOT, 'plugin', 'stop-hook.sh');
    const dataDir = path.join(tmpHome, '.gemini', 'antigravity', 'auto-handoff');
    fs.mkdirSync(dataDir, { recursive: true });

    // 1. 无 bridge.json 且无 stdin 时必须返回 {} 且退出码为 0
    const emptyRes = spawnSync('bash', [stopHookPath], {
      input: '',
      encoding: 'utf8',
      env: makeIsolatedEnv(tmpHome),
    });
    assert.equal(emptyRes.status, 0);
    assert.equal(emptyRes.stdout.trim(), '{}');

    // 2. 启动模拟 bridge HTTP 服务验证 notifyStop 通知
    const received = [];
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        received.push({
          method: req.method,
          url: req.url,
          headers: req.headers,
          body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'),
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      });
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    fs.writeFileSync(
      path.join(dataDir, 'bridge.json'),
      JSON.stringify({ pid: process.pid, host: '127.0.0.1', port, token: 'test-token-123', uiToken: 'ui-123' }),
      { mode: 0o600 }
    );

    const cid = '11111111-2222-3333-4444-555555555555';
    const hookRes = await runAsync('bash', [stopHookPath], {
      input: JSON.stringify({ conversationId: cid, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL' }),
      env: makeIsolatedEnv(tmpHome),
    });
    server.close();

    assert.equal(hookRes.status, 0);
    assert.equal(hookRes.stdout.trim(), '{}');
    assert.equal(received.length, 1);
    assert.equal(received[0].method, 'POST');
    assert.equal(received[0].url, '/api/action');
    assert.equal(received[0].headers['x-handoff-token'], 'test-token-123');
    assert.equal(received[0].body.action, 'notifyStop');
    assert.equal(received[0].body.conversationId, cid);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('install-linux.sh + uninstall-linux.sh end-to-end in isolated $HOME with proxy protection', { skip: process.platform === 'win32' }, () => {
  const tmpHome = makeTempHome();
  try {
    const env = makeIsolatedEnv(tmpHome);
    const installScript = path.join(PROJECT_ROOT, 'scripts', 'install-linux.sh');
    const uninstallScript = path.join(PROJECT_ROOT, 'scripts', 'uninstall-linux.sh');

    const appDesktopPath = path.join(tmpHome, '.local', 'share', 'applications', 'antigravity-app.desktop');
    const originalDesktop = [
      '[Desktop Entry]',
      'Name=Antigravity',
      'Exec=env HTTPS_PROXY=http://127.0.0.1:7890 HTTP_PROXY=http://127.0.0.1:7890 NO_PROXY=localhost,127.0.0.1 /opt/antigravity-app/antigravity %U',
      'Type=Application',
      '',
    ].join('\n');
    fs.writeFileSync(appDesktopPath, originalDesktop, 'utf8');

    const codexServicePath = path.join(tmpHome, '.config', 'systemd', 'user', 'antigravity-codex-theme.service');
    const originalCodexService = '[Unit]\nDescription=Codex Theme\n';
    fs.writeFileSync(codexServicePath, originalCodexService, 'utf8');

    // 预置旧版遗留桌面快捷方式：默认安装不应创建桌面快捷方式，且应自动清理遗留桌面图标
    const userDesktop = path.join(tmpHome, '桌面', 'Antigravity 自动续接助手.desktop');
    fs.writeFileSync(userDesktop, '[Desktop Entry]\nName=Legacy\n', 'utf8');

    // 执行一键安装（隔离测试跳过 systemctl --user）
    const installRes = spawnSync('bash', [installScript, '--no-systemd', '--no-repo-desktop'], {
      encoding: 'utf8',
      env,
    });
    assert.equal(installRes.status, 0, `安装失败:\n${installRes.stdout}\n${installRes.stderr}`);

    // 1. 验证 ~/.local/bin/node 软链
    const localNode = path.join(tmpHome, '.local', 'bin', 'node');
    assert.ok(fs.lstatSync(localNode).isSymbolicLink(), '应建立 ~/.local/bin/node 软链');
    assert.equal(fs.realpathSync(localNode), fs.realpathSync(NODE_BIN));

    // 2. 验证代理配置保留、.bak 备份与 --remote-debugging-port=0 追加
    const bakDesktop = fs.readFileSync(`${appDesktopPath}.bak`, 'utf8');
    assert.equal(bakDesktop, originalDesktop, '修改前必须写入原样 .bak 备份');
    const updatedDesktop = fs.readFileSync(appDesktopPath, 'utf8');
    assert.ok(
      updatedDesktop.includes('Exec=env HTTPS_PROXY=http://127.0.0.1:7890 HTTP_PROXY=http://127.0.0.1:7890 NO_PROXY=localhost,127.0.0.1 /opt/antigravity-app/antigravity --remote-debugging-port=0 %U'),
      `代理前缀或 %U 顺序异常: ${updatedDesktop}`
    );

    // 3. 验证插件软链与 hooks.json 安全
    const pluginLink = path.join(tmpHome, '.gemini', 'config', 'plugins', 'antigravity-auto-handoff');
    assert.ok(fs.lstatSync(pluginLink).isSymbolicLink());
    assert.equal(fs.realpathSync(pluginLink), fs.realpathSync(path.join(PROJECT_ROOT, 'plugin')));
    assert.ok(fs.existsSync(path.join(pluginLink, 'hooks.json')));

    // 4. 验证 CLI 包装与桌面 / 菜单快捷方式
    const cliWrapper = path.join(tmpHome, '.local', 'bin', 'agy-handoff');
    assert.ok(fs.existsSync(cliWrapper));
    const helpRes = spawnSync(cliWrapper, ['--help'], { encoding: 'utf8', env });
    assert.equal(helpRes.status, 0);
    assert.ok(helpRes.stdout.includes('open-panel'));

    const pkgVersion = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8')).version;
    const verRes = spawnSync(cliWrapper, ['--version'], { encoding: 'utf8', env });
    assert.equal(verRes.status, 0, `--version 失败: ${verRes.stderr}`);
    assert.ok(verRes.stdout.includes(pkgVersion), `期望输出包含版本号 ${pkgVersion}，实际: ${verRes.stdout}`);
    const shortVerRes = spawnSync(cliWrapper, ['-v'], { encoding: 'utf8', env });
    assert.equal(shortVerRes.status, 0, `-v 失败: ${shortVerRes.stderr}`);
    assert.ok(shortVerRes.stdout.includes(pkgVersion));

    const menuDesktop = path.join(tmpHome, '.local', 'share', 'applications', 'antigravity-auto-handoff.desktop');
    assert.ok(fs.existsSync(menuDesktop));
    assert.ok(fs.readFileSync(menuDesktop, 'utf8').includes('open-panel'));
    assert.equal(fs.existsSync(userDesktop), false, '默认安装不应生成桌面快捷方式，并应自动清理遗留桌面图标');

    // 5. 验证 systemd service 文件内容
    const serviceFile = path.join(tmpHome, '.config', 'systemd', 'user', 'antigravity-auto-handoff.service');
    const serviceText = fs.readFileSync(serviceFile, 'utf8');
    assert.ok(serviceText.includes(`ExecStart="${fs.realpathSync(NODE_BIN)}" "${path.join(PROJECT_ROOT, 'bin', 'agy-handoff.mjs')}" daemon`));

    // 6. 幂等重跑安装脚本：已有 --remote-debugging-port 与已有 ~/.local/bin/node 时原封不动跳过
    const customDesktopWithPort = originalDesktop.replace('/opt/antigravity-app/antigravity %U', '/opt/antigravity-app/antigravity --remote-debugging-port=9222 %U');
    fs.writeFileSync(appDesktopPath, customDesktopWithPort, 'utf8');
    const installRes2 = spawnSync('bash', [installScript, '--no-systemd', '--no-repo-desktop'], {
      encoding: 'utf8',
      env,
    });
    assert.equal(installRes2.status, 0);
    assert.equal(fs.readFileSync(appDesktopPath, 'utf8'), customDesktopWithPort, '已有 --remote-debugging-port 时严禁改动 .desktop');
    assert.equal(fs.existsSync(userDesktop), false);

    // 6b. 显式传入 --with-desktop-shortcut 时应创建桌面快捷方式
    const installWithDesktopRes = spawnSync('bash', [installScript, '--no-systemd', '--no-repo-desktop', '--with-desktop-shortcut'], {
      encoding: 'utf8',
      env,
    });
    assert.equal(installWithDesktopRes.status, 0);
    assert.ok(fs.existsSync(userDesktop), '传入 --with-desktop-shortcut 时应创建桌面快捷方式');
    assert.ok(fs.readFileSync(userDesktop, 'utf8').includes('open-panel'));

    // 7. 标准卸载（保留配置，绝不触碰 antigravity-app.desktop 与 codex-theme）
    const uninstallKeepRes = spawnSync('bash', [uninstallScript, '--no-systemd', '--yes'], {
      encoding: 'utf8',
      env,
    });
    assert.equal(uninstallKeepRes.status, 0);
    assert.ok(!fs.existsSync(serviceFile), '应移除 systemd service 文件');
    assert.ok(!fs.existsSync(pluginLink), '应移除插件软链');
    assert.ok(!fs.existsSync(cliWrapper), '应移除 CLI 入口');
    assert.ok(!fs.existsSync(menuDesktop), '应移除菜单快捷方式');
    assert.ok(!fs.existsSync(userDesktop), '应移除桌面快捷方式');
    assert.ok(fs.existsSync(path.join(env.AGY_HANDOFF_HOME, 'config.json')), '默认卸载应保留用户配置');
    assert.equal(fs.readFileSync(appDesktopPath, 'utf8'), customDesktopWithPort, '卸载绝不能修改 antigravity-app.desktop');
    assert.equal(fs.readFileSync(codexServicePath, 'utf8'), originalCodexService, '卸载绝不能影响 codex-theme');
    assert.ok(fs.existsSync(localNode), '卸载绝不能删除用户 ~/.local/bin/node');

    // 8. 彻底卸载 --purge-data
    const uninstallPurgeRes = spawnSync('bash', [uninstallScript, '--no-systemd', '--yes', '--purge-data'], {
      encoding: 'utf8',
      env,
    });
    assert.equal(uninstallPurgeRes.status, 0);
    assert.ok(!fs.existsSync(env.AGY_HANDOFF_HOME), '--purge-data 应清空数据目录');
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('agy-handoff open-panel and trigger work against active bridge.json', async () => {
  const tmpHome = makeTempHome();
  const dataDir = path.join(tmpHome, '.gemini', 'antigravity', 'auto-handoff');
  fs.mkdirSync(dataDir, { recursive: true });

  const actionCalls = [];
  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/api/status') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, daemon: { pid: process.pid }, config: { enabled: true } }));
      return;
    }
    if (req.method === 'POST' && req.url === '/api/action') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        actionCalls.push({
          token: req.headers['x-handoff-token'],
          body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'),
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, simulated: true }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    fs.writeFileSync(
      path.join(dataDir, 'bridge.json'),
      JSON.stringify({
        pid: process.pid,
        host: '127.0.0.1',
        port,
        token: 'api-secret-tok',
        uiToken: 'ui-panel-tok',
        startedAt: Date.now(),
      }),
      { mode: 0o600 }
    );

    const env = makeIsolatedEnv(tmpHome);
    const cliPath = path.join(PROJECT_ROOT, 'bin', 'agy-handoff.mjs');

    const openRes = await runAsync(NODE_BIN, [cliPath, 'open-panel', '--no-open', '--json'], {
      env,
    });
    assert.equal(openRes.status, 0, openRes.stderr);
    const openJson = JSON.parse(openRes.stdout);
    assert.equal(openJson.ok, true);
    assert.equal(openJson.url, `http://127.0.0.1:${port}/?token=ui-panel-tok`);

    const openCidRes = await runAsync(
      NODE_BIN,
      [cliPath, 'open-panel', '--no-open', '--cid', 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', '--json'],
      { env },
    );
    assert.equal(openCidRes.status, 0, openCidRes.stderr);
    const openCidJson = JSON.parse(openCidRes.stdout);
    assert.equal(openCidJson.ok, true);
    assert.equal(openCidJson.url, `http://127.0.0.1:${port}/?token=ui-panel-tok&cid=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee`);

    const trigRes = await runAsync(
      NODE_BIN,
      [cliPath, 'trigger', '--simulate', '--cid', 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', '--json'],
      { env }
    );
    assert.equal(trigRes.status, 0, trigRes.stderr);
    assert.equal(actionCalls.length, 1);
    assert.equal(actionCalls[0].token, 'api-secret-tok');
    assert.equal(actionCalls[0].body.action, 'simulate');
    assert.equal(actionCalls[0].body.conversationId, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
  } finally {
    server.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('install-linux.sh auto-detects nvm node without AGY_NODE_BIN and preserves existing ~/.local/bin/node', { skip: process.platform === 'win32' }, () => {
  const tmpHome = makeTempHome();
  try {
    const installScript = path.join(PROJECT_ROOT, 'scripts', 'install-linux.sh');
    const localBin = path.join(tmpHome, '.local', 'bin');
    fs.mkdirSync(localBin, { recursive: true });

    // 预置一个已有的 ~/.local/bin/node 标记文件（不得被覆盖）
    const existingNode = path.join(localBin, 'node');
    fs.writeFileSync(existingNode, '#!/bin/sh\necho existing\n', { mode: 0o755 });

    // 构造隔离的 ~/.nvm/versions/node/v22.14.0/bin/node 软链指向当前可用 node
    const nvmBinDir = path.join(tmpHome, '.nvm', 'versions', 'node', 'v22.14.0', 'bin');
    fs.mkdirSync(nvmBinDir, { recursive: true });
    fs.symlinkSync(NODE_BIN, path.join(nvmBinDir, 'node'));

    const env = makeIsolatedEnv(tmpHome, {
      AGY_NODE_BIN: '',
      PATH: '/usr/bin:/bin',
    });

    const installRes = spawnSync('bash', [installScript, '--no-systemd', '--no-repo-desktop'], {
      encoding: 'utf8',
      env,
    });
    assert.equal(installRes.status, 0, `nvm 自动探测安装失败:\n${installRes.stdout}\n${installRes.stderr}`);
    assert.equal(fs.readFileSync(existingNode, 'utf8'), '#!/bin/sh\necho existing\n', '不得覆盖已有的 ~/.local/bin/node');

    const serviceText = fs.readFileSync(
      path.join(tmpHome, '.config', 'systemd', 'user', 'antigravity-auto-handoff.service'),
      'utf8'
    );
    assert.ok(serviceText.includes(fs.realpathSync(NODE_BIN)), '应自动探测到 nvm 中的 Node >= 22.13 绝对路径');
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('agy-handoff daemon --once, doctor --json, and status --json work in isolated $HOME', () => {
  const tmpHome = makeTempHome();
  try {
    const env = makeIsolatedEnv(tmpHome, {
      AGY_BROWSER_ACTIVE_PORT_FILE: path.join(tmpHome, 'nonexistent-active-port'),
    });
    const cliPath = path.join(PROJECT_ROOT, 'bin', 'agy-handoff.mjs');

    const daemonOnceRes = spawnSync(NODE_BIN, [cliPath, 'daemon', '--once'], {
      encoding: 'utf8',
      env,
    });
    assert.equal(daemonOnceRes.status, 0, `daemon --once 失败:\n${daemonOnceRes.stderr}`);

    const doctorRes = spawnSync(NODE_BIN, [cliPath, 'doctor', '--json'], {
      encoding: 'utf8',
      env,
    });
    assert.equal(doctorRes.status, 0, doctorRes.stderr);
    const doctorJson = JSON.parse(doctorRes.stdout);
    assert.equal(doctorJson.checks.node.ok, true);

    const statusRes = spawnSync(NODE_BIN, [cliPath, 'status', '--json'], {
      encoding: 'utf8',
      env,
    });
    assert.equal(statusRes.status, 0, statusRes.stderr);
    const statusJson = JSON.parse(statusRes.stdout);
    assert.equal(statusJson.ok, true);
    assert.equal(statusJson.daemon.online, false);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('install-linux.sh falls back to antigravity.desktop when antigravity-app.desktop is absent and launcher script works', { skip: process.platform === 'win32' }, () => {
  const tmpHome = makeTempHome();
  try {
    const env = makeIsolatedEnv(tmpHome);
    const installScript = path.join(PROJECT_ROOT, 'scripts', 'install-linux.sh');
    const launcherScript = path.join(PROJECT_ROOT, '点我一键启动或设置.sh');

    const altDesktopPath = path.join(tmpHome, '.local', 'share', 'applications', 'antigravity.desktop');
    const originalAltDesktop = [
      '[Desktop Entry]',
      'Name=Antigravity',
      'Exec=env HTTPS_PROXY=http://127.0.0.1:7890 /usr/bin/antigravity %F',
      'Type=Application',
      '',
    ].join('\n');
    fs.writeFileSync(altDesktopPath, originalAltDesktop, 'utf8');

    const res = spawnSync('bash', [installScript, '--no-systemd', '--no-repo-desktop'], {
      encoding: 'utf8',
      env,
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(fs.readFileSync(`${altDesktopPath}.bak`, 'utf8'), originalAltDesktop);
    const updated = fs.readFileSync(altDesktopPath, 'utf8');
    assert.ok(updated.includes('Exec=env HTTPS_PROXY=http://127.0.0.1:7890 /usr/bin/antigravity --remote-debugging-port=0 %F'));

    // Replace ~/.local/bin/agy-handoff with a fast mock executable to verify 点我一键启动或设置.sh branch
    const cliWrapper = path.join(tmpHome, '.local', 'bin', 'agy-handoff');
    const markerFile = path.join(tmpHome, 'launcher-called.txt');
    fs.writeFileSync(
      cliWrapper,
      `#!/bin/sh\nprintf '%s' "$*" > ${JSON.stringify(markerFile)}\n`,
      { mode: 0o755 },
    );
    fs.chmodSync(cliWrapper, 0o755);

    const launchRes = spawnSync('bash', [launcherScript], { encoding: 'utf8', env });
    assert.equal(launchRes.status, 0, launchRes.stderr);
    assert.equal(fs.readFileSync(markerFile, 'utf8'), 'open-panel');
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

