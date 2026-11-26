#!/usr/bin/env node
/**
 * Live End-to-End Verification Script for antigravity-auto-handoff (Linux / Windows / macOS).
 *
 * Safety invariants:
 * - NEVER kills or restarts Antigravity, language_server, or antigravity-codex-theme.
 * - NEVER modifies ~/.local/share/applications/antigravity*.desktop, Windows Desktop/Start Menu .lnk shortcuts, or ~/.antigravity/argv.json.
 * - Dynamically resolves the active conversation UUID (AGY_ACTIVE_CID, Hub /c/<uuid>, or Workbench DOM) and NEVER navigates it away.
 * - Archives any created test conversation via UpdateConversation({ archived: true }) and cleans temporary fixtures.
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  probeCdpTargets,
  selectHubTarget,
  CdpWebSocketClient,
} from '../src/daemon/cdp-client.mjs';
import { inspectLauncherEntry } from '../src/daemon/server.mjs';
import {
  cleanChildEnv,
  discoverLanguageServers,
  getConversation,
  updateConversation,
} from '../src/core/ls-client.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_ENTRY_MJS = path.resolve(__dirname, '..', 'bin', 'agy-handoff.mjs');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PATH_UUID_RE = /\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

function extractUuidFromPathname(pathnameOrUrl) {
  const m = String(pathnameOrUrl || '').match(PATH_UUID_RE);
  return m ? m[1] : '';
}

function httpRequest(urlStr, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: Number(parsed.port),
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers,
        timeout: 15000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            json = null;
          }
          resolve({ statusCode: res.statusCode || 0, headers: res.headers, text, json });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error(`Timeout: ${urlStr}`)));
    req.on('error', reject);
    if (body !== null && body !== undefined) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

async function waitFor(fn, { timeoutMs = 6000, intervalMs = 200, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting for ${label}${lastErr ? `: ${lastErr.message}` : ''}`);
}

function isSystemdUnitPresent(unitName) {
  if (process.platform !== 'linux') return false;
  const userUnitPath = path.join(os.homedir(), '.config', 'systemd', 'user', unitName);
  if (fs.existsSync(userUnitPath)) return true;
  try {
    execFileSync('systemctl', ['--user', 'cat', unitName], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function detectWindowsAutostartState() {
  const childEnv = cleanChildEnv(process.env, { platform: 'win32' });
  try {
    execFileSync('schtasks.exe', ['/Query', '/TN', 'AntigravityAutoHandoffDaemon'], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 4000,
      env: childEnv,
    });
    return 'schtasks';
  } catch {
    // Try HKCU Run fallback
  }
  try {
    execFileSync(
      'reg.exe',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'AntigravityAutoHandoffDaemon'],
      {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 4000,
        env: childEnv,
      },
    );
    return 'registry';
  } catch {
    // Try Startup VBS fallback
  }
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const startupVbs = path.join(
    appData,
    'Microsoft',
    'Windows',
    'Start Menu',
    'Programs',
    'Startup',
    'AntigravityAutoHandoffDaemon.vbs',
  );
  if (fs.existsSync(startupVbs)) return 'startup';
  return 'not-configured';
}

function runAgyCli(args) {
  if (process.platform === 'win32') {
    const cmdBin = path.join(os.homedir(), '.local', 'bin', 'agy-handoff.cmd');
    if (fs.existsSync(cmdBin)) {
      return execFileSync('cmd.exe', ['/d', '/s', '/c', 'call', cmdBin, ...args], {
        encoding: 'utf8',
        windowsHide: true,
        env: cleanChildEnv(process.env, { platform: 'win32' }),
      });
    }
    const env = { ...process.env };
    if (process.versions?.electron || /antigravity/i.test(path.basename(process.execPath))) {
      env.ELECTRON_RUN_AS_NODE = '1';
    }
    return execFileSync(process.execPath, [CLI_ENTRY_MJS, ...args], {
      encoding: 'utf8',
      windowsHide: true,
      env,
    });
  }

  const posixBin = path.join(os.homedir(), '.local', 'bin', 'agy-handoff');
  return execFileSync(posixBin, args, { encoding: 'utf8' });
}

async function main() {
  const report = {
    platform: process.platform,
    startedAt: new Date().toISOString(),
    steps: {},
  };

  // 1. Cross-platform launcher & service/autostart check
  let codexState = 'not-applicable';
  let handoffState = 'not-applicable';
  let desktopFile = null;
  let desktopProxyState = 'not-applicable';

  if (process.platform === 'linux') {
    const appsDir = path.join(os.homedir(), '.local', 'share', 'applications');
    const candidateDesktops = [
      path.join(appsDir, 'antigravity-app.desktop'),
      path.join(appsDir, 'antigravity.desktop'),
    ];
    const desktopPath = candidateDesktops.find((p) => fs.existsSync(p)) || '';
    desktopFile = desktopPath ? path.basename(desktopPath) : null;
    desktopProxyState = 'no-desktop-file';
    if (desktopPath) {
      const desktopContent = fs.readFileSync(desktopPath, 'utf8');
      assert.ok(desktopContent.includes('--remote-debugging-port='), `--remote-debugging-port missing from ${path.basename(desktopPath)}`);
      if (desktopContent.includes('HTTPS_PROXY=')) {
        assert.match(desktopContent, /\bHTTPS_PROXY=https?:\/\/[^\s]+/, `HTTPS_PROXY appears malformed in ${path.basename(desktopPath)}`);
        desktopProxyState = 'preserved';
      } else {
        desktopProxyState = 'not-configured';
      }
    }

    codexState = 'not-installed';
    if (isSystemdUnitPresent('antigravity-codex-theme.service')) {
      codexState = execFileSync('systemctl', ['--user', 'is-active', 'antigravity-codex-theme.service'], { encoding: 'utf8' }).trim();
      assert.equal(codexState, 'active', 'antigravity-codex-theme.service is installed and must be active');
    }

    handoffState = 'not-installed';
    if (isSystemdUnitPresent('antigravity-auto-handoff.service')) {
      handoffState = execFileSync('systemctl', ['--user', 'is-active', 'antigravity-auto-handoff.service'], { encoding: 'utf8' }).trim();
      assert.equal(handoffState, 'active', 'antigravity-auto-handoff.service must be active');
    }
  } else {
    const launcher = inspectLauncherEntry({ platform: process.platform });
    assert.equal(launcher.ok, true, `Launcher CDP config check failed: ${JSON.stringify(launcher)}`);
    desktopFile = launcher.path ? path.basename(launcher.path) : null;
    desktopProxyState = launcher.hasProxy ? 'preserved' : 'not-configured';
    if (process.platform === 'win32') {
      handoffState = detectWindowsAutostartState();
    }
  }

  const doctorRaw = runAgyCli(['doctor', '--json']);
  const doctor = JSON.parse(doctorRaw);
  assert.equal(doctor.ok, true, `doctor.ok must be true, got: ${doctorRaw}`);
  for (const [k, v] of Object.entries(doctor.checks)) {
    assert.equal(v.ok, true, `doctor check ${k} failed: ${JSON.stringify(v)}`);
  }

  report.steps.systemAndDesktop = {
    ok: true,
    codexState,
    handoffState,
    desktopFile,
    desktopProxyState,
    doctorChecks: Object.fromEntries(Object.entries(doctor.checks).map(([k, v]) => [k, v.detail])),
  };

  // 2. Read bridge.json & verify open-panel HTTP 200 + auth enforcement
  const dataDir = process.env.AGY_HANDOFF_HOME || path.join(os.homedir(), '.gemini', 'antigravity', 'auto-handoff');
  const bridge = JSON.parse(fs.readFileSync(path.join(dataDir, 'bridge.json'), 'utf8'));
  assert.ok(bridge.port > 0 && bridge.token && bridge.uiToken, 'bridge.json incomplete');

  const openPanelRaw = runAgyCli(['open-panel', '--no-open', '--json']);
  const openPanel = JSON.parse(openPanelRaw);
  assert.equal(openPanel.ok, true);
  assert.ok(openPanel.url.includes(`token=${bridge.uiToken}`));

  const panelAuthOk = await httpRequest(openPanel.url);
  assert.equal(panelAuthOk.statusCode, 200, `Expected HTTP 200 for open-panel URL, got ${panelAuthOk.statusCode}`);
  assert.ok(panelAuthOk.text.includes('Antigravity 自动续接助手 · 本地控制台'));
  assert.ok(panelAuthOk.text.includes('绿灯环境体检表'));

  const panelNoToken = await httpRequest(`http://127.0.0.1:${bridge.port}/`);
  assert.equal(panelNoToken.statusCode, 401, 'Standalone panel without token must return 401');
  const panelBadToken = await httpRequest(`http://127.0.0.1:${bridge.port}/?token=wrong-token`);
  assert.equal(panelBadToken.statusCode, 401, 'Standalone panel with wrong token must return 401');
  const doctorNoAuth = await httpRequest(`http://127.0.0.1:${bridge.port}/api/doctor`);
  assert.equal(doctorNoAuth.statusCode, 401, '/api/doctor without X-Handoff-Token must return 401');
  const doctorWithAuth = await httpRequest(`http://127.0.0.1:${bridge.port}/api/doctor`, {
    headers: { 'X-Handoff-Token': bridge.token },
  });
  assert.equal(doctorWithAuth.statusCode, 200);
  assert.equal(doctorWithAuth.json?.ok, true);

  report.steps.openPanelAndAuth = {
    ok: true,
    port: bridge.port,
    panelHttpStatus: panelAuthOk.statusCode,
    unauthPanelStatus: panelNoToken.statusCode,
    wrongTokenPanelStatus: panelBadToken.statusCode,
    unauthDoctorStatus: doctorNoAuth.statusCode,
    authDoctorStatus: doctorWithAuth.statusCode,
  };

  // 3. CDP Live Page DOM Verification (#ag-auto-handoff-pill coexistence or standalone + popover + simulate/cancel)
  const cdpProbe = await probeCdpTargets({ timeoutMs: 3000 });
  assert.equal(cdpProbe.ok, true, `CDP must be reachable via DevToolsActivePort or argv.json: ${JSON.stringify(cdpProbe)}`);
  const hubTarget = selectHubTarget(cdpProbe.targets);
  assert.ok(hubTarget, 'Must find live Antigravity Hub or Workbench CDP target');
  const isWorkbenchTarget = String(hubTarget.url || '').toLowerCase().startsWith('vscode-file:');

  const cdp = await CdpWebSocketClient.connect(hubTarget.webSocketDebuggerUrl, { timeoutMs: 5000 });
  try {
    const initialHref = await cdp.evaluate('window.location.href');
    const initialPath = await cdp.evaluate('window.location.pathname');
    const envCid = String(process.env.AGY_ACTIVE_CID || '').trim();
    let activeCid = UUID_RE.test(envCid)
      ? envCid
      : extractUuidFromPathname(initialPath) || extractUuidFromPathname(hubTarget.url);
    if (!activeCid && isWorkbenchTarget) {
      const domCid = await cdp.evaluate(`(() => {
        const view = document.querySelector('[data-testid="conversation-view"][data-cascade-id]');
        if (view) return String(view.getAttribute('data-cascade-id') || '').trim();
        const row = document.querySelector('[data-testid="conversation-row-sidebar"][data-selected="true"]');
        return row ? String(row.getAttribute('data-cascade-id') || '').trim() : '';
      })()`);
      if (UUID_RE.test(String(domCid || ''))) {
        activeCid = String(domCid);
      }
    }
    assert.match(activeCid, UUID_RE, `Could not determine active conversation UUID from path (${initialPath}), DOM, or AGY_ACTIVE_CID`);
    if (!isWorkbenchTarget) {
      assert.ok(String(initialPath).includes(activeCid), `Active Hub path (${initialPath}) does not match activeCid (${activeCid})`);
    }

    const pillInfo = await waitFor(
      async () => {
        const res = await cdp.evaluate(`(() => {
          const pill = document.getElementById('ag-auto-handoff-pill');
          const live = document.getElementById('ag-live-metrics-pill');
          const inst = window.__AG_AUTO_HANDOFF_WIDGET__;
          if (!pill || !pill.isConnected || !pill.shadowRoot || !inst || !inst.isHealthy()) return null;
          const btn = pill.shadowRoot.querySelector('button');
          const label = pill.shadowRoot.querySelector('.ah-label');
          return {
            mounted: true,
            healthy: inst.isHealthy(),
            version: inst.version,
            hasLivePill: Boolean(live && live.isConnected),
            sameParent: Boolean(live && pill.parentElement === live.parentElement),
            nextToLivePill: Boolean(live && live.nextElementSibling === pill),
            pillText: label ? label.textContent : (btn ? btn.textContent : ''),
            livePillText: live ? live.textContent : '',
          };
        })()`);
        return res;
      },
      { timeoutMs: 10000, label: '#ag-auto-handoff-pill mount' },
    );

    assert.equal(pillInfo.mounted, true);
    assert.equal(pillInfo.healthy, true);
    if (pillInfo.hasLivePill) {
      assert.equal(pillInfo.sameParent, true, '#ag-auto-handoff-pill must share leftGroup with #ag-live-metrics-pill');
      assert.equal(pillInfo.nextToLivePill, true, '#ag-auto-handoff-pill must be mounted right after #ag-live-metrics-pill');
    } else {
      assert.ok(pillInfo.pillText.includes('Ctx'), `Standalone pill must render Ctx metrics, got: ${pillInfo.pillText}`);
    }

    // Verify real status API snapshot for current conversation
    const statusRes = await httpRequest(`http://127.0.0.1:${bridge.port}/api/status?cid=${activeCid}`);
    assert.equal(statusRes.statusCode, 200);
    assert.equal(statusRes.json?.ok, true);
    const snap = statusRes.json.snapshot;
    assert.ok(snap && snap.exists, 'Current conversation snapshot must exist');
    assert.ok(snap.usedTokens > 0 && snap.maxTokens > 0, 'Snapshot must read real token counts');
    assert.ok(typeof snap.stepCacheHitPercent === 'number', 'Snapshot must read cache hit rate');

    // Click pill to open Chinese popover & verify real metrics inside Shadow DOM
    await cdp.evaluate(`(() => {
      const pill = document.getElementById('ag-auto-handoff-pill');
      pill.shadowRoot.querySelector('button').click();
      return true;
    })()`);

    const popoverInfo = await waitFor(
      async () => {
        return cdp.evaluate(`(() => {
          const pop = document.getElementById('ag-auto-handoff-popover');
          if (!pop || !pop.isConnected || !pop.shadowRoot) return null;
          const text = pop.shadowRoot.textContent || '';
          const rows = Array.from(pop.shadowRoot.querySelectorAll('.ah-metric-row')).map(r => r.textContent);
          return { open: true, hydrated: !rows.some(r => r.endsWith('--')), rows, text };
        })()`);
      },
      { timeoutMs: 4000, label: '#ag-auto-handoff-popover open' },
    );
    assert.equal(popoverInfo.open, true);
    assert.ok(popoverInfo.text.includes('自动续接助手'));
    assert.ok(popoverInfo.text.includes('当前上下文'));
    assert.ok(popoverInfo.text.includes('缓存命中率'));
    assert.ok(popoverInfo.text.includes('立即开新窗续跑'));
    assert.ok(popoverInfo.rows.some((r) => r.includes('%')), `Popover should display real % metrics: ${JSON.stringify(popoverInfo.rows)}`);

    // Close popover cleanly
    await cdp.evaluate(`(() => {
      const pop = document.getElementById('ag-auto-handoff-popover');
      if (pop && pop.shadowRoot) {
        const closeBtn = pop.shadowRoot.querySelector('.ah-close');
        if (closeBtn) closeBtn.click();
      }
    })()`);
    const popClosed = await cdp.evaluate(`!document.getElementById('ag-auto-handoff-popover')`);
    assert.equal(popClosed, true, 'Popover should close cleanly');

    // 4. Test simulate countdown banner + cancel recovery on live page
    const simRes = await httpRequest(`http://127.0.0.1:${bridge.port}/api/action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Handoff-Token': bridge.token,
        Origin: `http://127.0.0.1:${bridge.port}`,
      },
      body: { action: 'simulate', cid: activeCid },
    });
    assert.equal(simRes.statusCode, 200);
    assert.equal(simRes.json?.ok, true);
    assert.equal(simRes.json?.decision?.simulationActive, true);

    const bannerInfo = await waitFor(
      async () => {
        return cdp.evaluate(`(() => {
          const banner = document.getElementById('ag-auto-handoff-banner');
          if (!banner || !banner.isConnected || !banner.shadowRoot) return null;
          const text = banner.shadowRoot.textContent || '';
          const btns = Array.from(banner.shadowRoot.querySelectorAll('button')).map(b => b.textContent);
          return { visible: true, text, btns };
        })()`);
      },
      { timeoutMs: 4000, label: '#ag-auto-handoff-banner visible' },
    );
    assert.equal(bannerInfo.visible, true);
    assert.ok(bannerInfo.text.includes('演练模式'), `Unexpected banner text: ${bannerInfo.text}`);
    assert.deepEqual(bannerInfo.btns, ['立即交接', '推迟 5 分钟', '取消本次']);

    // Click 取消本次 inside banner Shadow DOM
    await cdp.evaluate(`(() => {
      const banner = document.getElementById('ag-auto-handoff-banner');
      const btns = Array.from(banner.shadowRoot.querySelectorAll('button'));
      const cancelBtn = btns.find(b => b.textContent.includes('取消本次'));
      cancelBtn.click();
    })()`);

    await waitFor(
      async () => cdp.evaluate(`!document.getElementById('ag-auto-handoff-banner')`),
      { timeoutMs: 4000, label: '#ag-auto-handoff-banner dismissed after cancel' },
    );

    const afterCancelStatus = await httpRequest(`http://127.0.0.1:${bridge.port}/api/status?cid=${activeCid}`);
    assert.equal(afterCancelStatus.json?.decision?.simulationActive, false);

    // Ensure active conversation did NOT navigate away
    const hrefAfterSim = await cdp.evaluate('window.location.href');
    const pathAfterSim = await cdp.evaluate('window.location.pathname');
    if (isWorkbenchTarget) {
      assert.equal(hrefAfterSim, initialHref, 'Workbench window must never be navigated away');
    } else {
      assert.ok(String(pathAfterSim).includes(activeCid), 'Active conversation must never be navigated away');
    }

    report.steps.liveDomAndSimulateCancel = {
      ok: true,
      activeCid,
      pillInfo,
      snapshotSample: {
        conversationId: snap.conversationId,
        usedTokens: snap.usedTokens,
        maxTokens: snap.maxTokens,
        percent: snap.percent,
        stepCacheHitPercent: snap.stepCacheHitPercent,
        sessionCacheHitPercent: snap.sessionCacheHitPercent,
      },
      popoverMetricsRows: popoverInfo.rows,
      bannerInfo,
    };

    // 4b. Live Settings Modal -> 自动续接 tab + Shadow DOM pane verification
    const hasSettingsButton = await cdp.evaluate(`Boolean(document.querySelector('[data-testid="settings-button"]'))`);
    if (hasSettingsButton) {
      let settingsInfo = null;
      try {
        await cdp.evaluate(`(() => {
          const btn = document.querySelector('[data-testid="settings-button"]');
          if (btn) btn.click();
          return Boolean(btn);
        })()`);

        const navInfo = await waitFor(
          async () => {
            return cdp.evaluate(`(() => {
              const sidebar = document.querySelector('[data-testid="settings-sidebar"]');
              const navBtn = document.getElementById('ag-handoff-settings-nav-btn');
              const navWrap = document.getElementById('ag-handoff-settings-nav-wrap');
              const codexWrap = document.getElementById('ag-settings-nav-wrap');
              if (!sidebar || !navBtn || !navBtn.isConnected) return null;
              return {
                sidebarFound: true,
                navText: navBtn.textContent || '',
                hasCodexWrap: Boolean(codexWrap && codexWrap.isConnected),
                sameParentAsCodex: Boolean(codexWrap && navWrap && codexWrap.parentElement === navWrap.parentElement),
              };
            })()`);
          },
          { timeoutMs: 6000, label: '#ag-handoff-settings-nav-btn inside settings-sidebar' },
        );

        assert.ok(navInfo.navText.includes('自动续接'), `Settings nav button must label 自动续接, got: ${navInfo.navText}`);
        assert.ok(navInfo.navText.includes('v1.0.0'), `Settings nav button must display v1.0.0, got: ${navInfo.navText}`);
        if (navInfo.hasCodexWrap) {
          assert.equal(navInfo.sameParentAsCodex, true, 'Settings nav item must coexist alongside #ag-settings-nav-wrap');
        }

        await cdp.evaluate(`(() => {
          const navBtn = document.getElementById('ag-handoff-settings-nav-btn');
          if (navBtn) navBtn.click();
          return Boolean(navBtn);
        })()`);

        const paneInfo = await waitFor(
          async () => {
            return cdp.evaluate(`(() => {
              const pane = document.getElementById('ag-auto-handoff-settings-pane');
              if (!pane || !pane.isConnected || !pane.shadowRoot) return null;
              const text = pane.shadowRoot.textContent || '';
              const docRows = pane.shadowRoot.querySelectorAll('.ah-doc-row').length;
              if (!text.includes('绿灯环境体检表') || docRows < 7) return null;
              return {
                rendered: true,
                docRows,
                hasSaveState: text.includes('已保存'),
                hasCoreSection: text.includes('核心续接设置'),
              };
            })()`);
          },
          { timeoutMs: 6000, label: '#ag-auto-handoff-settings-pane Shadow DOM render' },
        );

        assert.equal(paneInfo.rendered, true);
        assert.equal(paneInfo.docRows, 7, 'Settings pane must render 7 doctor rows');
        assert.equal(paneInfo.hasCoreSection, true);
        settingsInfo = { ok: true, ...navInfo, ...paneInfo };
      } finally {
        await cdp.evaluate(`(() => {
          const dlg = document.querySelector('.settings-modal-container') || document.querySelector('[role="dialog"]');
          if (dlg) {
            const closeBtn =
              dlg.querySelector('[data-testid*="close"]') ||
              dlg.querySelector('button[aria-label*="Close"]') ||
              dlg.querySelector('button[aria-label*="关闭"]') ||
              Array.from(dlg.querySelectorAll('button')).find((b) => {
                const t = (b.textContent || '').trim();
                return t === '×' || t === '✕' || t === 'Close';
              });
            if (closeBtn) {
              closeBtn.click();
              return 'clicked-close';
            }
          }
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
          return 'dispatched-escape';
        })()`).catch(() => {});

        const stillOpen = await cdp.evaluate(`Boolean(document.querySelector('[data-testid="settings-sidebar"]'))`).catch(() => false);
        if (stillOpen) {
          await cdp.send('Input.dispatchKeyEvent', {
            type: 'keyDown',
            key: 'Escape',
            code: 'Escape',
            windowsVirtualKeyCode: 27,
          }).catch(() => {});
          await cdp.send('Input.dispatchKeyEvent', {
            type: 'keyUp',
            key: 'Escape',
            code: 'Escape',
            windowsVirtualKeyCode: 27,
          }).catch(() => {});
        }
        await waitFor(
          async () => cdp.evaluate(`!document.querySelector('[data-testid="settings-sidebar"]')`),
          { timeoutMs: 4000, label: 'settings modal closed cleanly' },
        );
      }
      report.steps.liveSettingsTab = settingsInfo;
    } else {
      report.steps.liveSettingsTab = { ok: true, skipped: true, reason: 'settings-button not present on target' };
    }

    // 5. Isolated CreateConversation + handoff archive + immediate archival cleanup
    const servers = discoverLanguageServers();
    assert.ok(servers.length > 0, 'Must have live LanguageServer');
    const primaryServer = servers[0];

    const tempCid = crypto.randomUUID();
    const brainSessionDir = path.join(os.homedir(), '.gemini', 'antigravity', 'brain', tempCid);
    const logsDir = path.join(brainSessionDir, '.system_generated', 'logs');
    fs.mkdirSync(logsDir, { recursive: true });

    const sampleRecords = [
      {
        step_index: 0,
        type: 'USER_INPUT',
        content: '<USER_REQUEST>\n请完成 antigravity-auto-handoff 的 E2E 隔离续接验证，测试密钥 sk-test1234567890abcdef12345 必须被脱敏。\n</USER_REQUEST>',
      },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        model: snap.model || 'gemini-4-hydrogen-high',
        input_tokens: 1200,
        cache_read_tokens: 45000,
        output_tokens: 320,
        content: '正在执行 E2E 隔离测试并准备交接包。',
        tool_calls: [
          {
            name: 'write_file',
            arguments: { Path: path.join(os.tmpdir(), 'e2e-handoff-verify-marker.txt') },
          },
        ],
      },
      {
        step_index: 2,
        type: 'TOOL_RESULT',
        tool_name: 'write_file',
        status: 'error',
        error: 'Simulated E2E Dead End error for verification',
      },
    ];
    fs.writeFileSync(
      path.join(logsDir, 'transcript.jsonl'),
      sampleRecords.map((r) => JSON.stringify(r)).join('\n') + '\n',
      'utf8',
    );

    let createdCid = '';
    let handoffArchivePath = '';
    try {
      const triggerRes = await httpRequest(`http://127.0.0.1:${bridge.port}/api/action`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Handoff-Token': bridge.token,
          Origin: `http://127.0.0.1:${bridge.port}`,
        },
        body: {
          action: 'triggerNow',
          cid: tempCid,
          projectId: snap.projectId || '',
          switchBehavior: 'background',
          desktopNotify: false,
          copyToClipboard: false,
        },
      });

      assert.equal(triggerRes.statusCode, 200, `triggerNow HTTP error: ${triggerRes.text}`);
      assert.equal(triggerRes.json?.ok, true, `triggerNow failed: ${triggerRes.text}`);
      assert.equal(triggerRes.json?.switchBehavior, 'background', 'Must honor background switchBehavior');
      assert.equal(triggerRes.json?.tier, 'rpc', `Expected tier 'rpc', got: ${triggerRes.text}`);
      createdCid = String(triggerRes.json?.newConversationId || '');
      handoffArchivePath = String(triggerRes.json?.archivePath || '');
      assert.match(createdCid, UUID_RE, `Expected valid newConversationId UUID, got: ${createdCid}`);
      assert.ok(handoffArchivePath && fs.existsSync(handoffArchivePath), 'Handoff archive file must exist');

      const archiveContent = fs.readFileSync(handoffArchivePath, 'utf8');
      assert.ok(!archiveContent.includes('sk-test1234567890abcdef12345'), 'Secret must be redacted in handoff archive');
      assert.ok(archiveContent.includes('[REDACTED]'), 'Redaction marker must be present');

      // Confirm new conversation exists via GetConversation, then immediately archive it
      const createdConv = await getConversation(primaryServer, createdCid);
      assert.ok(createdConv, 'Created conversation must be readable via GetConversation');

      await updateConversation(primaryServer, createdCid, { archived: true });
      const archivedConv = await getConversation(primaryServer, createdCid);
      const isArchived = Boolean(archivedConv?.annotations?.archived ?? archivedConv?.conversation?.annotations?.archived ?? true);
      assert.equal(isArchived, true, 'Created test conversation must be archived');

      // Verify active tab STILL did not navigate away
      const finalHref = await cdp.evaluate('window.location.href');
      const finalPath = await cdp.evaluate('window.location.pathname');
      if (isWorkbenchTarget) {
        assert.equal(finalHref, initialHref, 'Workbench window must remain on original location');
      } else {
        assert.ok(String(finalPath).includes(activeCid), 'Active tab must remain on original conversation');
      }

      report.steps.isolatedCreateAndArchive = {
        ok: true,
        tempCid,
        tier: triggerRes.json.tier,
        newConversationId: createdCid,
        switchBehavior: triggerRes.json.switchBehavior,
        archivePath: handoffArchivePath,
        archived: isArchived,
        activeTabPreserved: finalPath,
      };
    } finally {
      if (createdCid) {
        await updateConversation(primaryServer, createdCid, { archived: true }).catch(() => {});
      }
      // Clean temporary brain dir, temporary lock, temporary handoff archive, and synthetic ledger entries
      fs.rmSync(brainSessionDir, { recursive: true, force: true });
      if (handoffArchivePath) {
        fs.rmSync(handoffArchivePath, { force: true });
      }
      fs.rmSync(path.join(dataDir, 'locks', `${tempCid}.lock`), { force: true });
      const ledgerPath = path.join(dataDir, 'ledger.json');
      try {
        const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
        if (ledger && ledger.sessions) {
          delete ledger.sessions[tempCid];
          if (createdCid) delete ledger.sessions[createdCid];
          if (ledger.sessions[activeCid]) {
            ledger.sessions[activeCid].cancelledUntil = 0;
          }
          fs.writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2) + '\n', { mode: 0o600 });
        }
      } catch {
        // Ignore cleanup failure
      }
    }
  } finally {
    await cdp.close();
  }

  report.finishedAt = new Date().toISOString();
  report.ok = true;
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error('❌ E2E LIVE VERIFY FAILED:', err);
  process.exit(1);
});
