import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import {
  WS_OPCODE,
  CdpWebSocketClient,
  WebSocketFrameDecoder,
  computeWebSocketAcceptKey,
  discoverDevToolsActivePort,
  encodeWebSocketFrame,
  fetchCdpTargets,
  injectChatbarWidget,
  parseDevToolsActivePortContent,
  resolveDevToolsActivePortPaths,
  selectHubTarget,
  selectHubTargets,
} from '../src/daemon/cdp-client.mjs';
import {
  inspectLauncherEntry,
  inspectRunningAntigravityProcessWindows,
  isAllowedLoopbackOrigin,
  runDoctorCheck,
  startAutoHandoffDaemon,
} from '../src/daemon/server.mjs';
import { renderStandalonePanelHtml } from '../src/ui/standalone-panel.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const WIDGET_PATH = path.join(ROOT_DIR, 'src', 'ui', 'chatbar-widget.js');

// ─── 1. Static Trusted Types & Zero-innerHTML Audit ─────────────────────────

test('chatbar-widget.js passes strict Trusted Types static audit (zero innerHTML/insertAdjacentHTML)', () => {
  const src = fs.readFileSync(WIDGET_PATH, 'utf8');
  assert.equal(/\binnerHTML\b/i.test(src), false, 'innerHTML must never appear in chatbar-widget.js');
  assert.equal(/\bouterHTML\b/i.test(src), false, 'outerHTML must never appear in chatbar-widget.js');
  assert.equal(/\binsertAdjacentHTML\b/i.test(src), false, 'insertAdjacentHTML must never appear');
  assert.equal(/\bdocument\.write\b/i.test(src), false, 'document.write must never appear');
  assert.equal(/\beval\s*\(/i.test(src), false, 'eval() must never appear');
  assert.equal(/\bnew\s+Function\b/i.test(src), false, 'new Function must never appear');

  assert.match(src, /attachShadow\(\{\s*mode:\s*['"]open['"]\s*\}\)/);
  assert.match(src, /createElement\(/);
  assert.match(src, /\.textContent\s*=/);
  assert.match(src, /ag-auto-handoff-pill/);
  assert.match(src, /ag-auto-handoff-popover/);
  assert.match(src, /ag-auto-handoff-banner/);
  assert.match(src, /ag-live-metrics-pill/);
  assert.match(src, /ag-handoff-settings-nav-btn/);
  assert.match(src, /ag-auto-handoff-settings-pane/);
  assert.match(src, /WIDGET_VERSION\s*=\s*['"]1\.2\.0['"]/);
});

// ─── 2. chatbar-widget.js DOM Mounting, Coexistence & Interaction ───────────

function createMockDom({ withCodexPill = false, pathname = '/c/11111111-1111-1111-1111-111111111111', footerWidth = 680 } = {}) {
  const listeners = new Map();

  class MockNode {
    constructor(tagName = '') {
      this.tagName = tagName.toUpperCase();
      this.nodeType = 1;
      this.id = '';
      this.className = '';
      this.attributes = new Map();
      this.children = [];
      this.parentElement = null;
      this.style = {};
      this._textContent = '';
      this.shadowRoot = null;
      this.type = '';
      this.checked = false;
      this.value = '';
      this.title = '';
      this._rect = { top: 600, left: 300, width: 120, height: 24 };
      this._listeners = new Map();
      const self = this;
      this.classList = {
        contains(cls) {
          return String(self.className || '').split(/\s+/).includes(cls);
        },
        add(cls) {
          const set = new Set(String(self.className || '').split(/\s+/).filter(Boolean));
          set.add(cls);
          self.className = Array.from(set).join(' ');
        },
        remove(cls) {
          const set = new Set(String(self.className || '').split(/\s+/).filter(Boolean));
          set.delete(cls);
          self.className = Array.from(set).join(' ');
        },
      };
    }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === doc.body || cur === doc.head || cur === doc.documentElement) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    get firstElementChild() {
      return this.children[0] || null;
    }
    get textContent() {
      if (this._textContent) return this._textContent;
      if (this.children.length > 0) return this.children.map((c) => c.textContent).join('');
      return '';
    }
    set textContent(v) {
      this._textContent = String(v ?? '');
    }
    get nextElementSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 && idx + 1 < this.parentElement.children.length ? this.parentElement.children[idx + 1] : null;
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
      if (k === 'id') this.id = String(v);
      if (k === 'class') this.className = String(v);
    }
    removeAttribute(k) {
      this.attributes.delete(k);
      if (k === 'id') this.id = '';
      if (k === 'class') this.className = '';
    }
    hasAttribute(k) {
      if (k === 'id' && this.id) return true;
      return this.attributes.has(k);
    }
    getAttribute(k) {
      if (k === 'id' && this.id) return this.id;
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    }
    appendChild(child) {
      if (child.parentElement) child.parentElement.removeChild(child);
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    insertBefore(newChild, refChild) {
      if (!refChild) return this.appendChild(newChild);
      if (newChild.parentElement) newChild.parentElement.removeChild(newChild);
      const idx = this.children.indexOf(refChild);
      newChild.parentElement = this;
      if (idx === -1) this.children.push(newChild);
      else this.children.splice(idx, 0, newChild);
      return newChild;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) {
        this.children.splice(idx, 1);
        child.parentElement = null;
      }
      return child;
    }
    contains(target) {
      if (target === this) return true;
      for (const ch of this.children) {
        if (ch.contains(target)) return true;
      }
      return false;
    }
    attachShadow({ mode }) {
      const root = new MockNode('#shadow-root');
      root.mode = mode;
      root.host = this;
      this.shadowRoot = root;
      return root;
    }
    addEventListener(type, fn, options) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      const capture = typeof options === 'boolean' ? options : Boolean(options && options.capture);
      this._listeners.get(type).push({ fn, capture });
    }
    removeEventListener(type, fn, options) {
      const arr = this._listeners.get(type) || [];
      const capture = typeof options === 'boolean' ? options : Boolean(options && options.capture);
      this._listeners.set(type, arr.filter((entry) => entry.fn !== fn || entry.capture !== capture));
    }
    dispatchEvent(evt) {
      let stopped = false;
      const e = Object.assign(
        {
          target: this,
          stopPropagation() { stopped = true; },
          preventDefault() {},
        },
        evt,
      );
      const ancestors = [];
      let cur = this.parentElement;
      while (cur) {
        ancestors.unshift(cur);
        cur = cur.parentElement;
      }
      for (const anc of ancestors) {
        if (stopped) return;
        for (const entry of (anc._listeners.get(e.type) || []).slice()) {
          if (entry.capture) entry.fn(e);
        }
      }
      if (!stopped) {
        for (const entry of (this._listeners.get(e.type) || []).slice()) {
          entry.fn(e);
        }
      }
      for (let i = ancestors.length - 1; i >= 0; i--) {
        if (stopped) return;
        const anc = ancestors[i];
        for (const entry of (anc._listeners.get(e.type) || []).slice()) {
          if (!entry.capture) entry.fn(e);
        }
      }
    }
    matches(sel) {
      const parts = sel.split(',').map((s) => s.trim());
      for (const p of parts) {
        if (p === `[id="${this.id}"]` && this.id) return true;
        if (p === `[data-testid="${this.getAttribute('data-testid')}"]` && this.getAttribute('data-testid')) return true;
        const bareAttr = p.match(/^\[([a-zA-Z0-9_-]+)\]$/);
        if (bareAttr && this.hasAttribute(bareAttr[1])) return true;
        const eqAttr = p.match(/^\[([a-zA-Z0-9_-]+)="([^"]*)"\]$/);
        if (eqAttr && this.getAttribute(eqAttr[1]) === eqAttr[2]) return true;
        const prefixAttr = p.match(/^\[([a-zA-Z0-9_-]+)\^="([^"]*)"\]$/);
        if (prefixAttr) {
          const v = this.getAttribute(prefixAttr[1]);
          if (v !== null && v.startsWith(prefixAttr[2])) return true;
        }
        const subAttr = p.match(/^\[([a-zA-Z0-9_-]+)\*="([^"]*)"\]$/);
        if (subAttr) {
          const v = this.getAttribute(subAttr[1]);
          if (v !== null && v.includes(subAttr[2])) return true;
        }
        if (/^\.[a-zA-Z0-9_.-]+$/.test(p)) {
          const reqClasses = p.slice(1).split('.');
          const nodeClasses = String(this.className || '').split(/\s+/);
          if (reqClasses.every((c) => nodeClasses.includes(c))) return true;
        }
        if (p.startsWith('#') && this.id === p.slice(1)) return true;
        if (/^[a-zA-Z][a-zA-Z0-9-]*$/.test(p) && this.tagName === p.toUpperCase()) return true;
      }
      return false;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.children) {
          if (ch.matches(sel)) out.push(ch);
          walk(ch);
        }
        if (node.shadowRoot) walk(node.shadowRoot);
      };
      walk(this);
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches && cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    getBoundingClientRect() {
      return { ...this._rect };
    }
  }

  const doc = {
    hidden: false,
    documentElement: new MockNode('html'),
    head: new MockNode('head'),
    body: new MockNode('body'),
    createElement(tag) {
      return new MockNode(tag);
    },
    createElementNS(_ns, tag) {
      return new MockNode(tag);
    },
    getElementById(id) {
      const walk = (node) => {
        if (node.id === id) return node;
        for (const ch of node.children) {
          const found = walk(ch);
          if (found) return found;
        }
        return null;
      };
      return walk(this.head) || walk(this.body);
    },
    querySelectorAll(sel) {
      return this.body.querySelectorAll(sel);
    },
    querySelector(sel) {
      return this.body.querySelector(sel);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = listeners.get(type) || [];
      listeners.set(type, arr.filter((f) => f !== fn));
    },
    dispatchEvent(evt) {
      const e = Object.assign({ stopPropagation() {}, preventDefault() {} }, evt);
      for (const fn of listeners.get(e.type) || []) fn(e);
    },
  };

  const composerParent = new MockNode('div');
  const inputBox = new MockNode('div');
  inputBox.id = 'antigravity.agentSidePanelInputBox';
  const footerRow = new MockNode('div');
  footerRow.className = 'agy-composer-footer';
  footerRow._rect = { top: 600, left: 200, width: footerWidth, height: 32 };
  const leftGroup = new MockNode('div');
  const modelTrigger = new MockNode('button');
  modelTrigger.setAttribute('data-testid', 'model-selector-trigger');
  leftGroup.appendChild(modelTrigger);

  if (withCodexPill) {
    const codexPill = new MockNode('div');
    codexPill.id = 'ag-live-metrics-pill';
    leftGroup.appendChild(codexPill);
  }

  const rightGroup = new MockNode('div');
  footerRow.appendChild(leftGroup);
  footerRow.appendChild(rightGroup);
  inputBox.appendChild(footerRow);
  composerParent.appendChild(inputBox);
  doc.body.appendChild(composerParent);

  const pushCalls = [];
  const win = {
    document: doc,
    location: { pathname, search: '?project=proj-123', assign() {} },
    history: {
      pushState(_s, _t, url) {
        pushCalls.push(url);
        win.location.pathname = String(url).split('?')[0];
      },
    },
    PopStateEvent: class PopStateEvent {
      constructor(type) {
        this.type = type;
      }
    },
    dispatchEvent() {},
    addEventListener() {},
    removeEventListener() {},
    setInterval() { return 1; },
    clearInterval() {},
    setTimeout() { return 2; },
    clearTimeout() {},
    innerWidth: 1280,
    innerHeight: 800,
  };
  win.window = win;

  return { doc, win, leftGroup, inputBox, footerRow, pushCalls, MockNode };
}

test('chatbar-widget.js mounts standalone and coexists with #ag-live-metrics-pill via Shadow DOM', async () => {
  const widgetSrc = fs.readFileSync(WIDGET_PATH, 'utf8');

  // Case A: pure Antigravity without codex-theme
  const envA = createMockDom({ withCodexPill: false });
  const fetchCallsA = [];
  const mockStatusA = {
    ok: true,
    config: { enabled: true, mode: 'auto', warnPercent: 75, handoffPercent: 85, switchBehavior: 'navigate' },
    snapshot: { exists: true, percent: 62, usedTokens: 124000, maxTokens: 200000, stepCacheHitPercent: 91, sessionCacheHitPercent: 88 },
    decision: { phase: 'idle', countdownLeftSec: 0, chainDepth: 0, simulationActive: false },
    lineage: { chainDepth: 0 },
  };
  vm.runInNewContext(widgetSrc, envA.win);
  const resA = envA.win.__agMountAutoHandoffWidget({
    version: '1.0.0',
    configSig: 'sig-a',
    bridgeUrl: 'http://127.0.0.1:45678',
    apiToken: 'super-secret-api-token',
    consoleUrl: 'http://127.0.0.1:45678/?token=ui-tok',
    fetchFn: async (url, opts) => {
      fetchCallsA.push({ url, opts });
      return { status: 200, json: async () => mockStatusA };
    },
  });
  assert.equal(resA.ok, true);
  await new Promise((r) => setTimeout(r, 10));

  const pillA = envA.doc.getElementById('ag-auto-handoff-pill');
  assert.ok(pillA, 'pill should mount in leftGroup');
  assert.ok(pillA.shadowRoot, 'pill must use ShadowRoot');
  assert.equal(pillA.parentElement, envA.leftGroup);
  const pillLabelA = pillA.shadowRoot.querySelector('.ah-label').textContent;
  assert.match(pillLabelA, /Ctx 62% · 缓存 91% · 续接 85%/);
  assert.equal(envA.win.__AG_AUTO_HANDOFF_WIDGET__.apiToken, undefined, 'apiToken must not be exposed on window');
  assert.equal(fetchCallsA[0].opts.headers['X-Handoff-Token'], 'super-secret-api-token');

  // Click pill -> popover mounts in Shadow DOM; trigger simulate status -> banner mounts above inputBox
  pillA.shadowRoot.querySelector('.ah-pill-btn').dispatchEvent({ type: 'click' });
  const popA = envA.doc.getElementById('ag-auto-handoff-popover');
  assert.ok(popA && popA.shadowRoot, 'popover must mount with ShadowRoot');

  envA.win.__AG_AUTO_HANDOFF_WIDGET__.updateStatus({
    ...mockStatusA,
    decision: { phase: 'countdown', countdownLeftSec: 6, chainDepth: 0, simulationActive: true },
    pendingNavigateTo: {
      newConversationId: '22222222-2222-2222-2222-222222222222',
      switchBehavior: 'navigate',
    },
  });
  const bannerA = envA.doc.getElementById('ag-auto-handoff-banner');
  assert.ok(bannerA && bannerA.shadowRoot, 'countdown banner must mount with ShadowRoot');
  assert.equal(bannerA.nextElementSibling, envA.inputBox, 'banner should sit right above inputBox');
  assert.match(bannerA.shadowRoot.querySelector('.ah-banner-msg').textContent, /6s/);
  assert.equal(envA.pushCalls[0], '/c/22222222-2222-2222-2222-222222222222?project=proj-123');

  // Case B: coexisting with #ag-live-metrics-pill
  const envB = createMockDom({ withCodexPill: true });
  vm.runInNewContext(widgetSrc, envB.win);
  envB.win.__agMountAutoHandoffWidget({
    version: '1.0.0',
    configSig: 'sig-b',
    bridgeUrl: 'http://127.0.0.1:45678',
    apiToken: 'tok-b',
    fetchFn: async () => ({ status: 200, json: async () => mockStatusA }),
  });
  await new Promise((r) => setTimeout(r, 10));
  const codexPill = envB.doc.getElementById('ag-live-metrics-pill');
  const pillB = envB.doc.getElementById('ag-auto-handoff-pill');
  assert.equal(codexPill.nextElementSibling, pillB, 'handoff pill must sit directly after #ag-live-metrics-pill');
  assert.match(pillB.shadowRoot.querySelector('.ah-label').textContent, /续接 85%/);
  assert.doesNotMatch(pillB.shadowRoot.querySelector('.ah-label').textContent, /Ctx 62%/);
});

// ─── 3. CDP Discovery, Target Selection & RFC 6455 Framing ──────────────────

test('DevToolsActivePort parsing & Hub target filtering enforce loopback HTTPS Hub pages', () => {
  assert.deepEqual(parseDevToolsActivePortContent('\uFEFF34443\n/devtools/browser/abc-123\n'), {
    port: 34443,
    wsPath: '/devtools/browser/abc-123',
  });
  assert.equal(parseDevToolsActivePortContent('99999\n/ws'), null);
  assert.equal(parseDevToolsActivePortContent('34443\nno-leading-slash'), null);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ah-cdp-port-'));
  try {
    const portFile = path.join(tmpDir, 'DevToolsActivePort');
    fs.writeFileSync(portFile, '34443\n/devtools/browser/xyz\n');
    const found = discoverDevToolsActivePort({ activePortFile: portFile });
    assert.equal(found.port, 34443);
    assert.equal(found.wsPath, '/devtools/browser/xyz');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const targets = [
    {
      type: 'iframe',
      url: 'plugin://swarm--swarm_board/',
      webSocketDebuggerUrl: 'ws://127.0.0.1:34443/devtools/page/1',
      title: 'plugin',
    },
    {
      type: 'page',
      url: 'https://evil.example:35751/c/abc',
      webSocketDebuggerUrl: 'ws://127.0.0.1:34443/devtools/page/2',
      title: 'Evil',
    },
    {
      type: 'page',
      url: 'https://127.0.0.1:35751/api/status',
      webSocketDebuggerUrl: 'ws://127.0.0.1:34443/devtools/page/3',
      title: 'API',
    },
    {
      type: 'page',
      url: 'https://127.0.0.1:35751/c/11111111-2222-3333-4444-555555555555?project=p1',
      webSocketDebuggerUrl: 'ws://127.0.0.1:34443/devtools/page/HUB1',
      title: 'Antigravity',
    },
  ];
  const selected = selectHubTargets(targets);
  assert.equal(selected.length, 1);
  assert.equal(selectHubTarget(targets).webSocketDebuggerUrl, 'ws://127.0.0.1:34443/devtools/page/HUB1');
});

test('WebSocketFrameDecoder & encodeWebSocketFrame handle small/16-bit/64-bit/fragmented/interleaved ping frames', () => {
  // 16-bit masked frame (500 bytes)
  const payload16 = Buffer.alloc(500, 0x41);
  const frame16 = encodeWebSocketFrame({ opcode: WS_OPCODE.TEXT, payload: payload16, mask: true });
  const dec1 = new WebSocketFrameDecoder();
  const out16 = dec1.push(frame16);
  assert.equal(out16.length, 1);
  assert.equal(out16[0].opcode, WS_OPCODE.TEXT);
  assert.equal(out16[0].payload.equals(payload16), true);

  // 64-bit unmasked frame (70,000 bytes) fed in small chunks
  const payload64 = crypto.randomBytes(70000);
  const frame64 = encodeWebSocketFrame({ opcode: WS_OPCODE.BINARY, payload: payload64, mask: false });
  const dec2 = new WebSocketFrameDecoder();
  const decodedChunks = [];
  for (let i = 0; i < frame64.length; i += 1024) {
    decodedChunks.push(...dec2.push(frame64.subarray(i, i + 1024)));
  }
  assert.equal(decodedChunks.length, 1);
  assert.equal(decodedChunks[0].payload.equals(payload64), true);

  // Fragmented message with interleaved PING control frame
  const part1 = encodeWebSocketFrame({ opcode: WS_OPCODE.TEXT, payload: Buffer.from('hello '), fin: false, mask: false });
  const ping = encodeWebSocketFrame({ opcode: WS_OPCODE.PING, payload: Buffer.from('hb'), fin: true, mask: false });
  const part2 = encodeWebSocketFrame({ opcode: WS_OPCODE.CONTINUATION, payload: Buffer.from('world'), fin: true, mask: false });
  const combined = Buffer.concat([part1, ping, part2]);
  const dec3 = new WebSocketFrameDecoder();
  const outFrag = [];
  for (let i = 0; i < combined.length; i += 3) {
    outFrag.push(...dec3.push(combined.subarray(i, i + 3)));
  }
  assert.equal(outFrag.length, 2);
  assert.equal(outFrag[0].opcode, WS_OPCODE.PING);
  assert.equal(outFrag[0].payload.toString('utf8'), 'hb');
  assert.equal(outFrag[1].opcode, WS_OPCODE.TEXT);
  assert.equal(outFrag[1].payload.toString('utf8'), 'hello world');
});

test('CdpWebSocketClient & injectChatbarWidget perform live WebSocket handshake, evaluate, and hot-reload', async () => {
  const server = http.createServer();
  const activeSockets = new Set();
  const evaluatedExpressions = [];
  let mountedVersion = null;
  let mountedSig = null;

  server.on('upgrade', (req, socket) => {
    activeSockets.add(socket);
    socket.on('close', () => activeSockets.delete(socket));
    const key = req.headers['sec-websocket-key'];
    const accept = computeWebSocketAcceptKey(key);
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    const decoder = new WebSocketFrameDecoder();
    socket.on('data', (chunk) => {
      for (const msg of decoder.push(chunk)) {
        if (msg.opcode === WS_OPCODE.TEXT) {
          const reqObj = JSON.parse(msg.payload.toString('utf8'));
          if (reqObj.method === 'Runtime.evaluate') {
            const expr = reqObj.params.expression;
            evaluatedExpressions.push(expr);
            let value;
            if (expr.includes('version_mismatch')) {
              const healthy = Boolean(mountedVersion && expr.includes(JSON.stringify(mountedVersion)));
              value = healthy && expr.includes(mountedSig) ? { mounted: true, version: mountedVersion } : { mounted: false };
            } else {
              mountedVersion = expr.includes('"1.0.1"') ? '1.0.1' : '1.0.0';
              const m = expr.match(/"configSig":"([^"]+)"/);
              mountedSig = m ? m[1] : '';
              value = { ok: true, version: mountedVersion };
            }
            const respFrame = encodeWebSocketFrame({
              opcode: WS_OPCODE.TEXT,
              payload: Buffer.from(JSON.stringify({ id: reqObj.id, result: { result: { value } } }), 'utf8'),
              mask: false,
            });
            socket.write(respFrame);
          }
        } else if (msg.opcode === WS_OPCODE.CLOSE) {
          socket.end();
        }
      }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const client = await CdpWebSocketClient.connect(`ws://127.0.0.1:${port}/devtools/page/TEST`);
    const widgetSource = fs.readFileSync(WIDGET_PATH, 'utf8');

    const first = await injectChatbarWidget(client, {
      scriptSource: widgetSource,
      widgetVersion: '1.0.0',
      bridgeUrl: 'http://127.0.0.1:41000',
      apiToken: 'tok-secret-123',
    });
    assert.equal(first.injected, true);
    assert.equal(first.status, 'mounted');

    const second = await injectChatbarWidget(client, {
      scriptSource: widgetSource,
      widgetVersion: '1.0.0',
      bridgeUrl: 'http://127.0.0.1:41000',
      apiToken: 'tok-secret-123',
    });
    assert.equal(second.injected, false);
    assert.equal(second.status, 'already_mounted');

    const upgrade = await injectChatbarWidget(client, {
      scriptSource: widgetSource,
      widgetVersion: '1.0.1',
      bridgeUrl: 'http://127.0.0.1:41000',
      apiToken: 'tok-secret-123',
    });
    assert.equal(upgrade.injected, true);
    assert.equal(upgrade.result.version, '1.0.1');

    await client.close();
  } finally {
    for (const s of activeSockets) {
      try { s.destroy(); } catch {}
    }
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

// ─── 4. Bridge HTTP Server, Auth, CORS, Actions & Doctor ────────────────────

test('startAutoHandoffDaemon enforces loopback CORS, PNA preflight, X-Handoff-Token auth, and zero token leaks', async () => {
  assert.equal(isAllowedLoopbackOrigin('https://127.0.0.1:35751'), true);
  assert.equal(isAllowedLoopbackOrigin('http://localhost:3000'), true);
  assert.equal(isAllowedLoopbackOrigin('https://evil.example'), false);
  assert.equal(isAllowedLoopbackOrigin('null'), false);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ah-daemon-test-'));
  const dataDir = path.join(tmpRoot, 'data');
  const agyDir = path.join(tmpRoot, 'agy');
  const activePortFile = path.join(tmpRoot, 'DevToolsActivePort');
  const cid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

  fs.mkdirSync(path.join(agyDir, 'brain', cid, '.system_generated', 'logs'), { recursive: true });
  fs.writeFileSync(
    path.join(agyDir, 'brain', cid, '.system_generated', 'logs', 'transcript.jsonl'),
    JSON.stringify({
      step_index: 0,
      type: 'USER_INPUT',
      timestamp: '2026-11-26T00:00:00Z',
      text: '请实现自动续接单元测试',
    }) +
      '\n' +
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        timestamp: '2026-11-26T00:00:02Z',
        model: 'claude-sonnet-4-5',
        input_tokens: 15000,
        cache_read_tokens: 135000,
        output_tokens: 800,
        text: '正在编写测试',
      }) +
      '\n'
  );

  let dispatchedPayload = null;
  const daemon = await startAutoHandoffDaemon({
    dataDir,
    geminiAntigravityDir: agyDir,
    activePortFile,
    runOnce: true,
    coreDeps: {
      discoverLanguageServers: () => [],
      dispatchNewConversation: async (opts) => {
        dispatchedPayload = opts;
        return { ok: true, tier: 'rpc', newConversationId: 'ffffffff-1111-2222-3333-444444444444' };
      },
    },
  });

  try {
    // bridge.json permissions must be 0o600 (POSIX only; Windows NTFS lacks POSIX mode bits)
    const bridgeStat = fs.statSync(daemon.bridgePath);
    if (process.platform !== 'win32') {
      assert.equal(bridgeStat.mode & 0o777, 0o600);
    }
    const bridgeJson = JSON.parse(fs.readFileSync(daemon.bridgePath, 'utf8'));
    assert.equal(bridgeJson.token, daemon.token);
    assert.equal(bridgeJson.uiToken, daemon.uiToken);

    // CORS Preflight from Hub HTTPS Origin with PNA header
    const preflightRes = await fetch(`${daemon.url}/api/config`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://127.0.0.1:35751',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type, x-handoff-token',
        'Access-Control-Request-Private-Network': 'true',
      },
    });
    assert.equal(preflightRes.status, 204);
    assert.equal(preflightRes.headers.get('access-control-allow-origin'), 'https://127.0.0.1:35751');
    assert.equal(preflightRes.headers.get('access-control-allow-private-network'), 'true');

    // Non-loopback Origin rejected with 403
    const evilRes = await fetch(`${daemon.url}/api/status`, {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(evilRes.status, 403);

    // Unauthenticated POST /api/config rejected with 401
    const unauthCfg = await fetch(`${daemon.url}/api/config`, {
      method: 'POST',
      headers: { Origin: 'https://127.0.0.1:35751', 'Content-Type': 'application/json' },
      body: JSON.stringify({ handoffPercent: 90 }),
    });
    assert.equal(unauthCfg.status, 401);

    // Unauthenticated POST /api/action rejected with 401
    const unauthAct = await fetch(`${daemon.url}/api/action`, {
      method: 'POST',
      headers: { Origin: 'https://127.0.0.1:35751', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'simulate', cid }),
    });
    assert.equal(unauthAct.status, 401);

    // GET /api/status returns status without leaking apiToken or uiToken
    const statusRes = await fetch(`${daemon.url}/api/status?cid=${cid}`, {
      headers: { Origin: 'https://127.0.0.1:35751' },
    });
    assert.equal(statusRes.status, 200);
    const statusText = await statusRes.text();
    assert.equal(statusText.includes(daemon.token), false, 'GET /api/status must never leak apiToken');
    assert.equal(statusText.includes(daemon.uiToken), false, 'GET /api/status must never leak uiToken');
    const statusJson = JSON.parse(statusText);
    assert.equal(statusJson.ok, true);
    assert.equal(statusJson.snapshot.conversationId, cid);
    assert.equal(statusJson.snapshot.percent, 75);

    // Authenticated POST /api/config updates config with warn <= handoff - 5 clamping
    const cfgRes = await fetch(`${daemon.url}/api/config`, {
      method: 'POST',
      headers: {
        Origin: 'https://127.0.0.1:35751',
        'Content-Type': 'application/json',
        'X-Handoff-Token': daemon.token,
      },
      body: JSON.stringify({ handoffPercent: 80, warnPercent: 79 }),
    });
    assert.equal(cfgRes.status, 200);
    const cfgJson = await cfgRes.json();
    assert.equal(cfgJson.config.handoffPercent, 80);
    assert.equal(cfgJson.config.warnPercent, 75);

    // Authenticated simulate -> typing -> cancel -> triggerNow
    const simRes = await fetch(`${daemon.url}/api/action`, {
      method: 'POST',
      headers: {
        Origin: 'https://127.0.0.1:35751',
        'Content-Type': 'application/json',
        'X-Handoff-Token': daemon.token,
      },
      body: JSON.stringify({ action: 'simulate', cid }),
    });
    const simJson = await simRes.json();
    assert.equal(simJson.ok, true);
    assert.equal(simJson.decision.simulationActive, true);
    assert.equal(simJson.decision.phase, 'countdown');

    const typRes = await fetch(`${daemon.url}/api/action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Handoff-Token': daemon.token,
      },
      body: JSON.stringify({ action: 'typing', cid, isTyping: true }),
    });
    const typJson = await typRes.json();
    assert.equal(typJson.decision.phase, 'typing_paused');

    await fetch(`${daemon.url}/api/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Handoff-Token': daemon.token },
      body: JSON.stringify({ action: 'typing', cid, isTyping: false }),
    });

    const cancelRes = await fetch(`${daemon.url}/api/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Handoff-Token': daemon.token },
      body: JSON.stringify({ action: 'cancel', cid }),
    });
    const cancelJson = await cancelRes.json();
    assert.equal(cancelJson.decision.simulationActive, false);

    const trigRes = await fetch(`${daemon.url}/api/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Handoff-Token': daemon.token },
      body: JSON.stringify({ action: 'triggerNow', cid, projectId: 'proj-xyz' }),
    });
    const trigJson = await trigRes.json();
    assert.equal(trigJson.ok, true);
    assert.equal(trigJson.newConversationId, 'ffffffff-1111-2222-3333-444444444444');
    assert.ok(dispatchedPayload && dispatchedPayload.promptText.includes('自动续接'));

    // Regression: child session must not inherit parent's usedTokens as floorTokens
    const ledgerAfterHandoff = JSON.parse(fs.readFileSync(path.join(dataDir, 'ledger.json'), 'utf8'));
    assert.equal(ledgerAfterHandoff.sessions['ffffffff-1111-2222-3333-444444444444'].floorTokens, null);
    const childStatusJson = await (
      await fetch(`${daemon.url}/api/status?cid=ffffffff-1111-2222-3333-444444444444`)
    ).json();
    assert.equal(childStatusJson.decision.effectiveThresholdPercent, 80);

    // Regression: body.conversationId compatibility + manual triggerNow must respect switchBehavior: 'background'
    const cidBg = 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff';
    fs.mkdirSync(path.join(agyDir, 'brain', cidBg, '.system_generated', 'logs'), { recursive: true });
    fs.writeFileSync(
      path.join(agyDir, 'brain', cidBg, '.system_generated', 'logs', 'transcript.jsonl'),
      JSON.stringify({ step_index: 0, type: 'USER_INPUT', timestamp: '2026-11-26T00:00:00Z', text: '测试后台模式' }) + '\n'
    );
    await fetch(`${daemon.url}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Handoff-Token': daemon.token },
      body: JSON.stringify({ switchBehavior: 'background' }),
    });
    const stopRes = await fetch(`${daemon.url}/api/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Handoff-Token': daemon.token },
      body: JSON.stringify({ action: 'notifyStop', conversationId: cidBg }),
    });
    const stopJson = await stopRes.json();
    assert.equal(stopJson.ok, true);
    assert.equal(stopJson.snapshot.conversationId, cidBg);

    const bgTrigRes = await fetch(`${daemon.url}/api/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Handoff-Token': daemon.token },
      body: JSON.stringify({ action: 'triggerNow', conversationId: cidBg }),
    });
    const bgTrigJson = await bgTrigRes.json();
    assert.equal(bgTrigJson.ok, true);
    assert.equal(bgTrigJson.switchBehavior, 'background');
    const bgStatus = await (await fetch(`${daemon.url}/api/status?cid=${cidBg}`)).json();
    assert.equal(bgStatus.pendingNavigateTo.switchBehavior, 'background');

    // Standalone console auth check
    const noTokHtml = await fetch(`${daemon.url}/`);
    assert.equal(noTokHtml.status, 401);

    const okHtml = await fetch(daemon.consoleUrl);
    assert.equal(okHtml.status, 200);
    const htmlText = await okHtml.text();
    assert.match(htmlText, /绿灯环境体检表/);
    assert.match(htmlText, /Antigravity 自动续接助手/);

    // Doctor check
    const docReport = await runDoctorCheck({
      dataDir,
      geminiAntigravityDir: agyDir,
      activePortFile,
    });
    assert.equal(typeof docReport.ok, 'boolean');
    assert.equal(docReport.checks.node.ok, true);
    assert.equal(docReport.checks.daemon.ok, true);
  } finally {
    await daemon.stop();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

// ─── 5. Standalone Panel Zero-External-Resource & XSS Escaping Test ─────────

test('renderStandalonePanelHtml produces zero-external-resource HTML and escapes script-breaking payloads', () => {
  const html = renderStandalonePanelHtml({
    port: 41234,
    token: 'tok-xyz',
    initialStatus: {
      config: { enabled: true, mode: 'auto', warnPercent: 75, handoffPercent: 85, countdownSec: 8, switchBehavior: 'navigate' },
      snapshot: { conversationId: 'cid"</script><script>alert(1)</script>' },
      recentHandoffs: [
        { oldConversationId: '11111111', newConversationId: '22222222', archivePath: '/tmp/<b>evil</b>.md' },
      ],
    },
    doctorReport: {
      checks: {
        node: { ok: true, detail: 'v22.14.0' },
        languageServer: { ok: false, detail: 'offline' },
      },
    },
  });

  assert.doesNotMatch(html, /<script\s+src=/i);
  assert.doesNotMatch(html, /<link\s+[^>]*href=["']https?:/i);
  assert.doesNotMatch(html, /<\/script><script>alert\(1\)<\/script>/i);
  assert.match(html, /&lt;b&gt;evil&lt;\/b&gt;/);
  assert.match(html, /\\u003c\/script\\u003e/);
});

// ─── 6. Windows Cross-Platform Regressions ──────────────────────────────────

test('renderStandalonePanelHtml uses cross-platform wording (no hardcoded .desktop or notify-send) and escapes Windows paths', () => {
  const html = renderStandalonePanelHtml({
    port: 41234,
    token: 'tok-win',
    initialStatus: {
      config: { enabled: true, mode: 'auto', warnPercent: 75, handoffPercent: 85, countdownSec: 8, switchBehavior: 'navigate' },
      recentHandoffs: [
        { oldConversationId: '11111111', newConversationId: '22222222', archivePath: 'C:\\Users\\张三\\handoffs\\h.md' },
      ],
    },
    doctorReport: {
      checks: {
        desktopEntry: { ok: true, detail: '已开启 CDP 调试（argv.json 已配置端口 9222）' },
      },
    },
  });

  assert.equal(html.includes('.desktop 代理环境变量保护'), false, 'must not hardcode Linux .desktop label');
  assert.equal(html.includes('notify-send'), false, 'must not hardcode Linux notify-send label');
  assert.match(html, /桌面启动器与 CDP\/代理配置/);
  assert.match(html, /发送系统桌面通知/);
  assert.ok(html.includes('C:\\Users\\张三\\handoffs\\h.md'));
});

test('chatbar-widget.js never calls history.pushState or location.assign under vscode-file:// Workbench URLs', async () => {
  const widgetSrc = fs.readFileSync(WIDGET_PATH, 'utf8');
  const envWb = createMockDom({ withCodexPill: false, pathname: '/c:/Users/alice/resources/app/workbench.html' });
  const assignCalls = [];
  envWb.win.location = {
    protocol: 'vscode-file:',
    href: 'vscode-file://vscode-app/c:/Users/alice/resources/app/workbench.html',
    pathname: '/c:/Users/alice/resources/app/workbench.html',
    search: '',
    assign(url) {
      assignCalls.push(url);
    },
  };
  envWb.win.setTimeout = (fn) => {
    fn();
    return 1;
  };

  const mockStatus = {
    ok: true,
    config: { enabled: true, mode: 'auto', warnPercent: 75, handoffPercent: 85, switchBehavior: 'navigate' },
    snapshot: { exists: true, percent: 50, usedTokens: 100000, maxTokens: 200000, stepCacheHitPercent: 90, sessionCacheHitPercent: 85 },
    decision: { phase: 'idle', countdownLeftSec: 0, chainDepth: 0, simulationActive: false },
    lineage: { chainDepth: 0 },
  };

  vm.runInNewContext(widgetSrc, envWb.win);
  envWb.win.__agMountAutoHandoffWidget({
    version: '1.0.0',
    configSig: 'sig-wb',
    bridgeUrl: 'http://127.0.0.1:45678',
    apiToken: 'tok-wb',
    fetchFn: async (_url, opts) => {
      if (opts && opts.method === 'POST') {
        return {
          status: 200,
          json: async () => ({ ok: true, newConversationId: '33333333-3333-3333-3333-333333333333', switchBehavior: 'navigate' }),
        };
      }
      return { status: 200, json: async () => mockStatus };
    },
  });
  await new Promise((r) => setTimeout(r, 10));

  // Pending navigate status must NOT navigate Workbench URL
  envWb.win.__AG_AUTO_HANDOFF_WIDGET__.updateStatus({
    ...mockStatus,
    pendingNavigateTo: {
      newConversationId: '22222222-2222-2222-2222-222222222222',
      switchBehavior: 'navigate',
    },
  });
  assert.equal(envWb.pushCalls.length, 0, 'must not pushState on vscode-file:// Workbench');
  assert.equal(assignCalls.length, 0, 'must not location.assign on vscode-file:// Workbench');

  // Manual triggerNow click inside popover must ALSO skip navigation and show Workbench hint toast
  const pill = envWb.doc.getElementById('ag-auto-handoff-pill');
  pill.shadowRoot.querySelector('.ah-pill-btn').dispatchEvent({ type: 'click' });
  const pop = envWb.doc.getElementById('ag-auto-handoff-popover');
  const triggerBtn = pop.shadowRoot.querySelector('.is-primary');
  triggerBtn.dispatchEvent({ type: 'click' });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(envWb.pushCalls.length, 0, 'triggerNow must not pushState on vscode-file:// Workbench');
  assert.equal(assignCalls.length, 0, 'triggerNow must not location.assign on vscode-file:// Workbench');
  assert.match(pop.shadowRoot.querySelector('.ah-toast').textContent, /会话列表/);
});

test('cdp-client: fetchCdpTargets probes loopback hosts concurrently and resolveDevToolsActivePortPaths isolates custom homedir', async () => {
  // 1. Live mock HTTP server on 127.0.0.1 succeeds immediately even when racing ['::1', '127.0.0.1']
  const mockServer = http.createServer((req, res) => {
    if (req.url === '/json/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([{ type: 'page', title: 'Antigravity', url: 'https://127.0.0.1:44444/' }]));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const livePort = mockServer.address().port;
  try {
    const targets = await fetchCdpTargets(livePort, 1500, { hosts: ['::1', '127.0.0.1'] });
    assert.equal(targets.length, 1);
    assert.equal(targets[0].title, 'Antigravity');
  } finally {
    await new Promise((resolve) => mockServer.close(resolve));
  }

  // 2. Closed port rejects promptly within timeoutMs without 2x sequential latency
  const closedServer = http.createServer();
  await new Promise((resolve) => closedServer.listen(0, '127.0.0.1', resolve));
  const closedPort = closedServer.address().port;
  await new Promise((resolve) => closedServer.close(resolve));

  const t0 = Date.now();
  await assert.rejects(() => fetchCdpTargets(closedPort, 1500), (err) => {
    assert.ok(err instanceof Error);
    return true;
  });
  assert.ok(Date.now() - t0 < 2500, 'closed port probe should stay bounded by a single timeout window');

  // 3. Isolated homedir (without explicit env) must not leak host process.env.APPDATA, and win32 dedup is case-insensitive
  const prevAppData = process.env.APPDATA;
  try {
    process.env.APPDATA = 'C:\\HostOnly\\AppData\\Roaming';
    const isolatedPaths = resolveDevToolsActivePortPaths({
      platform: 'win32',
      homedir: 'D:\\Isolated Home\\User',
    });
    assert.equal(
      isolatedPaths.some((p) => p.includes('HostOnly')),
      false,
      `isolated homedir must not inherit host APPDATA: ${JSON.stringify(isolatedPaths)}`,
    );
    assert.deepEqual(isolatedPaths, [
      'D:\\Isolated Home\\User\\AppData\\Roaming\\Antigravity\\DevToolsActivePort',
      'D:\\Isolated Home\\User\\AppData\\Roaming\\Antigravity - Insiders\\DevToolsActivePort',
    ]);

    const dedupPaths = resolveDevToolsActivePortPaths({
      platform: 'win32',
      homedir: 'C:\\Users\\Alice',
      env: { APPDATA: 'c:\\users\\alice\\appdata\\roaming' },
    });
    assert.equal(dedupPaths.length, 2, 'case-only duplicates on win32 should be deduplicated');
  } finally {
    if (prevAppData === undefined) delete process.env.APPDATA;
    else process.env.APPDATA = prevAppData;
  }
});

test('server: inspectLauncherEntry on win32 enforces UTF-8 PowerShell, direct-exe-only filter, and isolated homeDir safety', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ah-win-launcher-中文 空格-'));
  try {
    // 1. Mocked PowerShell: inspect script invariants + Chinese path with UTF-8 BOM stdout
    let capturedScript = '';
    const mockSpawn = (_cmd, args) => {
      capturedScript = args[args.length - 1] || '';
      return {
        status: 0,
        stdout:
          '\uFEFF' +
          JSON.stringify([
            {
              path: 'C:\\Users\\张三\\桌面\\Antigravity.lnk',
              target: 'C:\\Users\\张三\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe',
              arguments: '--remote-debugging-port=0',
              hasCdpFlag: true,
              hasProxy: false,
            },
          ]),
        stderr: '',
      };
    };

    const resMock = inspectLauncherEntry({
      platform: 'win32',
      homeDir: tmpHome,
      env: { USERPROFILE: 'C:\\Users\\DifferentHostUser' },
      spawnSyncFn: mockSpawn,
    });
    assert.equal(resMock.ok, true);
    assert.equal(resMock.path, 'C:\\Users\\张三\\桌面\\Antigravity.lnk');
    assert.match(
      capturedScript,
      /\[Console\]::OutputEncoding\s*=\s*\[System\.Text\.Encoding\]::UTF8/,
      'PowerShell script must set UTF-8 OutputEncoding to prevent Chinese mojibake',
    );
    assert.equal(
      capturedScript.includes('$isNamedLnk'),
      false,
      'must not use $isNamedLnk wrapper heuristic that false-matches wscript.exe shortcuts',
    );
    assert.match(capturedScript, /Antigravity\( - Insiders\)\?\\\.exe\$/);

    // 2. Real (non-mocked) isolated homeDir without argv.json: must NOT scan host Desktop/Programs
    const resIsolatedEmpty = inspectLauncherEntry({
      platform: 'win32',
      homeDir: tmpHome,
      env: { USERPROFILE: os.homedir() },
    });
    assert.equal(resIsolatedEmpty.ok, false, 'empty isolated homeDir must not inherit host shortcuts');
    assert.equal(resIsolatedEmpty.path, path.join(tmpHome, '.antigravity', 'argv.json'));

    // 3. Explicit homeDir with argv.json ONLY (no direct shortcut with --remote-debugging-port)
    //    must report ok=false on win32 because standalone Antigravity.exe ignores argv.json
    fs.mkdirSync(path.join(tmpHome, '.antigravity'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpHome, '.antigravity', 'argv.json'),
      '{\r\n  "remote-debugging-port": 9222\r\n}\r\n',
      'utf8',
    );
    const resIsolatedArgv = inspectLauncherEntry({
      platform: 'win32',
      homeDir: tmpHome,
      env: { USERPROFILE: os.homedir() },
    });
    assert.equal(resIsolatedArgv.ok, false, 'argv.json alone must not false-green win32 desktopEntry');
    assert.equal(resIsolatedArgv.hasArgvPort, true);
    assert.equal(resIsolatedArgv.hasCdpFlag, false);
    assert.equal(resIsolatedArgv.path, path.join(tmpHome, '.antigravity', 'argv.json'));
    assert.match(resIsolatedArgv.detail, /9222/);
    assert.match(resIsolatedArgv.detail, /独立桌面端不读取 argv\.json/);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('server: inspectLauncherEntry detects TaskBar & Desktop skippedWrappers / shadowing and runDoctorCheck diagnoses running Antigravity.exe without CDP flag', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ah-win-doctor-diag-'));
  try {
    const agyDir = path.join(tmpHome, '.gemini', 'antigravity');
    const dataDir = path.join(agyDir, 'auto-handoff');
    fs.mkdirSync(path.join(tmpHome, '.antigravity'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpHome, '.antigravity', 'argv.json'),
      '{\r\n  "remote-debugging-port": 9222\r\n}\r\n',
      'utf8',
    );

    // 1. Start Menu has --remote-debugging-port=0, but Desktop has wscript.exe wrapper -> ok=false
    let capturedShortcutScript = '';
    const wrapperShadowSpawn = (_cmd, args) => {
      capturedShortcutScript = args[args.length - 1] || '';
      return {
        status: 0,
        stdout: JSON.stringify({
          shortcuts: [
            {
              path: 'C:\\Users\\alice\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Antigravity.lnk',
              target: 'C:\\Users\\alice\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe',
              arguments: '--remote-debugging-port=0',
              hasCdpFlag: true,
              hasProxy: false,
              location: 'programs',
            },
          ],
          skippedWrappers: [
            {
              path: 'C:\\Users\\alice\\Desktop\\Antigravity.lnk',
              name: 'Antigravity.lnk',
              target: 'C:\\Windows\\System32\\wscript.exe',
              arguments: '"C:\\Users\\alice\\.gemini\\antigravity\\scratch\\launch-hidden.vbs"',
              location: 'desktop',
            },
          ],
        }),
        stderr: '',
      };
    };

    const entryShadowed = inspectLauncherEntry({
      platform: 'win32',
      homeDir: tmpHome,
      env: { USERPROFILE: tmpHome },
      spawnSyncFn: wrapperShadowSpawn,
    });
    assert.match(capturedShortcutScript, /User Pinned\\TaskBar/, 'must scan TaskBar pinned shortcuts');
    assert.equal(entryShadowed.ok, false, 'Desktop wrapper shadowing Start Menu must not be green');
    assert.equal(entryShadowed.hasCdpFlag, true);
    assert.equal(entryShadowed.skippedWrappers.length, 1);
    assert.deepEqual(entryShadowed.shadowedBy, ['C:\\Users\\alice\\Desktop\\Antigravity.lnk']);
    assert.match(entryShadowed.detail, /wscript\.exe/);

    // 2. TaskBar direct shortcut missing --remote-debugging-port also shadows Start Menu -> ok=false
    const taskbarShadowSpawn = () => ({
      status: 0,
      stdout: JSON.stringify({
        shortcuts: [
          {
            path: 'C:\\Users\\alice\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Antigravity.lnk',
            target: 'C:\\Users\\alice\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe',
            arguments: '--remote-debugging-port=0',
            hasCdpFlag: true,
            hasProxy: false,
            location: 'programs',
          },
          {
            path: 'C:\\Users\\alice\\AppData\\Roaming\\Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar\\Antigravity.lnk',
            target: 'C:\\Users\\alice\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe',
            arguments: '',
            hasCdpFlag: false,
            hasProxy: false,
            location: 'taskbar',
          },
        ],
        skippedWrappers: [],
      }),
      stderr: '',
    });
    const entryTaskbar = inspectLauncherEntry({
      platform: 'win32',
      homeDir: tmpHome,
      env: { USERPROFILE: tmpHome },
      spawnSyncFn: taskbarShadowSpawn,
    });
    assert.equal(entryTaskbar.ok, false, 'TaskBar shortcut without CDP flag must surface warning');
    assert.equal(entryTaskbar.shadowedBy.length, 1);
    assert.match(entryTaskbar.detail, /TaskBar/);

    // 3. inspectRunningAntigravityProcessWindows filters renderer/sidecar/node scripts and parses main GUI process
    let capturedProcScript = '';
    const runningProcs = inspectRunningAntigravityProcessWindows({
      spawnSyncFn: (_cmd, args) => {
        capturedProcScript = args[args.length - 1] || '';
        return {
          status: 0,
          stdout: JSON.stringify({
            processes: [
              {
                pid: 15344,
                name: 'Antigravity.exe',
                commandLine: 'C:\\Users\\alice\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe',
                hasCdpFlag: false,
              },
            ],
          }),
          stderr: '',
        };
      },
    });
    assert.match(capturedProcScript, /Win32_Process/);
    assert.match(capturedProcScript, /--type=/);
    assert.match(capturedProcScript, /--import=/);
    assert.equal(runningProcs.length, 1);
    assert.equal(runningProcs[0].pid, 15344);
    assert.equal(runningProcs[0].hasCdpFlag, false);

    // 4. Shortcut-only mock payload must be safely ignored by inspectRunningAntigravityProcessWindows
    const ignoredProcs = inspectRunningAntigravityProcessWindows({
      spawnSyncFn: () => ({
        status: 0,
        stdout: JSON.stringify([{ path: 'C:\\Desktop\\Antigravity.lnk', hasCdpFlag: true }]),
        stderr: '',
      }),
    });
    assert.deepEqual(ignoredProcs, []);

    // 5. runDoctorCheck diagnoses running Antigravity.exe missing --remote-debugging-port
    const docReport = await runDoctorCheck({
      dataDir,
      geminiAntigravityDir: agyDir,
      activePortFile: path.join(tmpHome, 'missing-DevToolsActivePort'),
      platform: 'win32',
      homeDir: tmpHome,
      env: { USERPROFILE: tmpHome },
      spawnSyncFn: (_cmd, args) => {
        const script = args[args.length - 1] || '';
        if (script.includes('Win32_Process')) {
          return {
            status: 0,
            stdout: JSON.stringify({
              processes: [
                {
                  pid: 15344,
                  name: 'Antigravity.exe',
                  commandLine: 'C:\\Users\\alice\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe',
                  hasCdpFlag: false,
                },
              ],
            }),
            stderr: '',
          };
        }
        return wrapperShadowSpawn(_cmd, args);
      },
    });
    assert.equal(docReport.checks.cdp.ok, false);
    assert.match(docReport.checks.cdp.detail, /PID 15344/);
    assert.match(docReport.checks.cdp.detail, /--remote-debugging-port/);
    assert.match(docReport.checks.cdp.detail, /独立桌面端不读取 argv\.json/);
    assert.equal(docReport.checks.desktopEntry.ok, false);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('chatbar-widget.js handles Antigravity 2.0 multi-composer filtering, direct .agy-composer-footer fallback, split-pane CID, responsive narrow width, theme classes, and Shadow DOM composedPath', async () => {
  const widgetSrc = fs.readFileSync(WIDGET_PATH, 'utf8');
  const mockStatus = {
    ok: true,
    config: { enabled: true, mode: 'auto', warnPercent: 75, handoffPercent: 85, switchBehavior: 'navigate' },
    snapshot: { exists: true, percent: 62, usedTokens: 124000, maxTokens: 200000, stepCacheHitPercent: 91, sessionCacheHitPercent: 88 },
    decision: { phase: 'idle', countdownLeftSec: 0, chainDepth: 0, simulationActive: false },
    lineage: { chainDepth: 0 },
  };

  // Build realistic Antigravity 2.0 DOM:
  // - Excluded composers (side-panel-composer, subagent-tab-composer, voice-dock-composer)
  // - Hidden composer (0x0 rect)
  // - Unfocused split pane (CID aaa...) vs Focused split pane (CID bbb..., NO #antigravity.agentSidePanelInputBox and NO model-selector-trigger!)
  const env = createMockDom({ pathname: '/home', footerWidth: 480 });
  const { doc, win, MockNode } = env;
  doc.body.children = [];
  doc.body.classList.add('theme-dark');

  function makeComposer({ testIdWrapper, attrWrapper, paneId, unfocused, cascadeId, hidden, footerWidth }) {
    const outer = new MockNode('div');
    if (paneId) {
      outer.setAttribute('data-pane-id', paneId);
      if (unfocused) outer.setAttribute('data-pane-unfocused', '');
    }
    const view = new MockNode('div');
    if (cascadeId) {
      view.setAttribute('data-testid', 'conversation-view');
      view.setAttribute('data-cascade-id', cascadeId);
    }
    const wrap = new MockNode('div');
    if (testIdWrapper) wrap.setAttribute('data-testid', testIdWrapper);
    if (attrWrapper) wrap.setAttribute(attrWrapper, '');
    const footer = new MockNode('div');
    footer.className = 'agy-composer-footer';
    footer.setAttribute('data-agent-composer-root', '');
    footer._rect = hidden
      ? { top: 0, left: 0, width: 0, height: 0 }
      : { top: 620, left: 100, width: footerWidth, height: 32 };
    const left = new MockNode('div');
    const right = new MockNode('div');
    footer.appendChild(left);
    footer.appendChild(right);
    wrap.appendChild(footer);
    view.appendChild(wrap);
    outer.appendChild(view);
    doc.body.appendChild(outer);
    return { outer, view, footer, left, right };
  }

  const sideComp = makeComposer({ attrWrapper: 'data-side-panel-composer', footerWidth: 480 });
  const subComp = makeComposer({ testIdWrapper: 'subagent-tab-composer', footerWidth: 480 });
  const voiceComp = makeComposer({ testIdWrapper: 'voice-dock-composer', footerWidth: 480 });
  const hiddenComp = makeComposer({
    paneId: 'pane-hidden',
    cascadeId: '99999999-9999-9999-9999-999999999999',
    hidden: true,
    footerWidth: 480,
  });
  const unfocusedPane = makeComposer({
    paneId: 'pane-1',
    unfocused: true,
    cascadeId: '11111111-1111-1111-1111-111111111111',
    footerWidth: 480,
  });
  const focusedPane = makeComposer({
    paneId: 'pane-2',
    unfocused: false,
    cascadeId: '22222222-2222-2222-2222-222222222222',
    footerWidth: 480,
  });

  const requestedUrls = [];
  vm.runInNewContext(widgetSrc, win);
  const res = win.__agMountAutoHandoffWidget({
    version: '1.1.0',
    configSig: 'sig-v2',
    bridgeUrl: 'http://127.0.0.1:45678',
    apiToken: 'tok-v2',
    fetchFn: async (url) => {
      requestedUrls.push(url);
      return { status: 200, json: async () => mockStatus };
    },
  });
  assert.equal(res.ok, true);
  await new Promise((r) => setTimeout(r, 10));

  const pill = doc.getElementById('ag-auto-handoff-pill');
  assert.ok(pill, 'pill must mount via direct .agy-composer-footer > div:first-child fallback');
  assert.equal(pill.parentElement, focusedPane.left, 'must mount in focused split pane, ignoring excluded/hidden/unfocused composers');
  assert.equal(sideComp.left.children.length, 0);
  assert.equal(subComp.left.children.length, 0);
  assert.equal(voiceComp.left.children.length, 0);
  assert.equal(hiddenComp.left.children.length, 0);
  assert.equal(unfocusedPane.left.children.length, 0);
  assert.equal(pill.getAttribute('data-theme'), 'dark', 'must detect body.classList theme-dark');
  assert.ok(
    requestedUrls.some((u) => u.includes('cid=22222222-2222-2222-2222-222222222222')),
    `must extract focused split-pane data-cascade-id, got: ${JSON.stringify(requestedUrls)}`,
  );

  // Narrow (480px) -> compact label with full tooltip
  const btn = pill.shadowRoot.querySelector('.ah-pill-btn');
  const label = pill.shadowRoot.querySelector('.ah-label');
  assert.equal(label.textContent, '62% · 续接 85%');
  assert.match(btn.title, /上下文 62%.*缓存命中 91%.*85%/);

  // Ultra-narrow (360px) -> ultra-compact label
  focusedPane.footer._rect.width = 360;
  win.__AG_AUTO_HANDOFF_WIDGET__.updateStatus(mockStatus);
  assert.equal(label.textContent, '续接 85%');

  // Shadow DOM click inside popover using composedPath() must keep popover open; outside click closes it
  btn.dispatchEvent({ type: 'click' });
  const pop = doc.getElementById('ag-auto-handoff-popover');
  assert.ok(pop && pop.isConnected, 'popover should open on pill click');

  doc.dispatchEvent({
    type: 'click',
    target: doc.body,
    composedPath: () => [pop.shadowRoot, pop, doc.body],
  });
  assert.equal(pop.isConnected, true, 'click whose composedPath includes popoverHost must NOT close popover');

  doc.dispatchEvent({
    type: 'click',
    target: doc.body,
    composedPath: () => [doc.body],
  });
  assert.equal(pop.isConnected, false, 'click outside pill and popover must close popover');

  // Throttled MutationObserver must NOT synchronously re-scan DOM per streaming token burst
  let queryAllCount = 0;
  const origQueryAll = doc.querySelectorAll.bind(doc);
  doc.querySelectorAll = (sel) => {
    queryAllCount += 1;
    return origQueryAll(sel);
  };
  let observerCb = null;
  let scheduledTimers = [];
  win.MutationObserver = class MockObserver {
    constructor(cb) {
      observerCb = cb;
    }
    observe() {}
    disconnect() {}
  };
  win.setTimeout = (fn, ms) => {
    scheduledTimers.push({ fn, ms });
    return scheduledTimers.length;
  };
  win.__AG_AUTO_HANDOFF_WIDGET__.destroy();
  win.__agMountAutoHandoffWidget({
    version: '1.1.0',
    configSig: 'sig-mo',
    bridgeUrl: 'http://127.0.0.1:45678',
    apiToken: 'tok-mo',
    fetchFn: async () => ({ status: 200, json: async () => mockStatus }),
  });
  queryAllCount = 0;
  scheduledTimers = [];
  for (let i = 0; i < 20; i += 1) {
    observerCb([]);
  }
  assert.equal(queryAllCount, 0, 'burst of 20 mutations while pill is connected must not synchronously call querySelectorAll');
  assert.equal(scheduledTimers.length, 1, 'burst of 20 mutations should coalesce into a single throttled check');
});

test('renderStandalonePanelHtml surfaces CDP capsule injection status and escapes target errors', () => {
  const htmlErr = renderStandalonePanelHtml({
    port: 41234,
    token: 'tok-cdp-err',
    initialStatus: {
      daemon: {
        cdp: {
          ok: false,
          port: 9222,
          targets: 1,
          mountedCount: 0,
          injectedCount: 0,
          errors: [{ targetUrl: 'https://127.0.0.1:65397/', error: '<script>boom()</script>' }],
        },
      },
    },
    doctorReport: {
      checks: {
        cdp: { ok: true, detail: '端口 9222 · 已匹配 1 个 Hub 页面' },
      },
    },
  });
  assert.match(htmlErr, /聊天栏胶囊注入状态/);
  assert.match(htmlErr, /&lt;script&gt;boom\(\)&lt;\/script&gt;/);
  assert.equal(htmlErr.includes('<script>boom()</script>'), false);

  const htmlOk = renderStandalonePanelHtml({
    port: 41234,
    token: 'tok-cdp-ok',
    initialStatus: {
      daemon: {
        cdp: {
          ok: true,
          port: 34443,
          targets: 2,
          mountedCount: 2,
          injectedCount: 1,
          errors: [],
        },
      },
    },
    doctorReport: { checks: {} },
  });
  assert.match(htmlOk, /已挂载 2\/2 个 Antigravity 窗口胶囊/);
});

test('server: startAutoHandoffDaemon supports isolated homeDir with Chinese+space path and normalizes config without temp-dir churn', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ah-daemon-中文 路径-'));
  const dataDir = path.join(tmpHome, '.gemini', 'antigravity', 'auto-handoff');
  const agyDir = path.join(tmpHome, '.gemini', 'antigravity');
  const beforeTmpEntries = new Set(fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('ah-cfg-')));

  const daemon = await startAutoHandoffDaemon({
    homeDir: tmpHome,
    dataDir,
    geminiAntigravityDir: agyDir,
    runOnce: true,
    coreDeps: {
      discoverLanguageServers: () => [],
    },
  });

  try {
    const cfgRes = await fetch(`${daemon.url}/api/config`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Handoff-Token': daemon.token,
      },
      body: JSON.stringify({ handoffPercent: 70, warnPercent: 69 }),
    });
    assert.equal(cfgRes.status, 200);
    const cfgJson = await cfgRes.json();
    assert.equal(cfgJson.config.handoffPercent, 70);
    assert.equal(cfgJson.config.warnPercent, 65);

    const docRes = await fetch(`${daemon.url}/api/doctor`, {
      headers: { 'X-Handoff-Token': daemon.token },
    });
    assert.equal(docRes.status, 200);
    const docJson = await docRes.json();
    assert.equal(docJson.checks.daemon.ok, true);
    assert.equal(docJson.checks.desktopEntry.ok, false, 'isolated empty homeDir must not leak host desktopEntry');

    const afterTmpEntries = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('ah-cfg-'));
    const newTmpCfgDirs = afterTmpEntries.filter((n) => !beforeTmpEntries.has(n));
    assert.equal(newTmpCfgDirs.length, 0, 'config normalization must not create ah-cfg-* temp dirs');
  } finally {
    await daemon.stop();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

// ─── 7. Native Settings Sidebar Tab & Shadow DOM Pane ───────────────────────

test('chatbar-widget.js mounts Settings sidebar tab + Shadow DOM pane, coexists with Codex 主题, loads 7-row doctor, saves config, and preserves hot-reload state', async () => {
  const widgetSrc = fs.readFileSync(WIDGET_PATH, 'utf8');
  const env = createMockDom({ withCodexPill: true });
  const { doc, win, MockNode } = env;

  // Build realistic Antigravity Settings modal DOM with Codex 主题 sidebar item
  const dlg = new MockNode('div');
  dlg.className = 'settings-modal-container';
  dlg.setAttribute('role', 'dialog');
  dlg.setAttribute('data-ag-codex-settings-open', '1');
  win.__ag_settings_tab_open = true;

  const splitRow = new MockNode('div');
  splitRow.className = 'relative flex w-full h-full';

  const sidebar = new MockNode('div');
  sidebar.setAttribute('data-testid', 'settings-sidebar');
  const listRoot = new MockNode('div');
  const spacer = new MockNode('div');
  const firstNavGroup = new MockNode('div');

  const nativeBtn = new MockNode('button');
  nativeBtn.setAttribute('data-testid', 'settings-nav-item-Account');
  nativeBtn.textContent = 'Account';

  const codexDivider = new MockNode('div');
  codexDivider.id = 'ag-settings-nav-divider';
  const codexWrap = new MockNode('div');
  codexWrap.id = 'ag-settings-nav-wrap';
  const codexBtn = new MockNode('button');
  codexBtn.id = 'ag-settings-nav-btn';
  codexBtn.textContent = 'Codex 主题';
  codexWrap.appendChild(codexBtn);

  // Simulate Codex 主题's own capture listener closing Codex settings on non-codex button click
  sidebar.addEventListener(
    'click',
    (ev) => {
      const btn = ev.target && ev.target.closest && ev.target.closest('button');
      if (btn && btn.id !== 'ag-settings-nav-btn') {
        dlg.removeAttribute('data-ag-codex-settings-open');
        win.__ag_settings_tab_open = false;
      }
    },
    true,
  );

  firstNavGroup.appendChild(nativeBtn);
  firstNavGroup.appendChild(codexDivider);
  firstNavGroup.appendChild(codexWrap);
  listRoot.appendChild(spacer);
  listRoot.appendChild(firstNavGroup);
  sidebar.appendChild(listRoot);

  const rightPane = new MockNode('div');
  const nativeRightContent = new MockNode('div');
  nativeRightContent.textContent = 'Native Settings Content';
  rightPane.appendChild(nativeRightContent);

  splitRow.appendChild(sidebar);
  splitRow.appendChild(rightPane);
  dlg.appendChild(splitRow);
  doc.body.appendChild(dlg);

  const statusPayload = {
    ok: true,
    config: {
      enabled: true,
      mode: 'auto',
      warnPercent: 75,
      handoffPercent: 85,
      countdownSec: 8,
      switchBehavior: 'navigate',
      maxChainDepth: 2,
      copyToClipboard: true,
      desktopNotify: true,
    },
    snapshot: { exists: true, percent: 62, usedTokens: 124000, maxTokens: 200000, stepCacheHitPercent: 91, sessionCacheHitPercent: 88 },
    decision: { phase: 'idle', countdownLeftSec: 0, chainDepth: 0, simulationActive: false },
    lineage: { chainDepth: 0 },
    recentHandoffs: [
      { oldConversationId: '11111111-aaaa-bbbb-cccc-111111111111', newConversationId: '22222222-aaaa-bbbb-cccc-222222222222', archivePath: '/tmp/h1.md', chainDepth: 1 },
    ],
  };

  const doctorPayload = {
    ok: true,
    checks: {
      node: { ok: true, detail: 'v22.14.0' },
      languageServer: { ok: true, detail: '在线 1 个实例' },
      agentapi: { ok: true, detail: '可用 (/usr/local/bin/agentapi)' },
      cdp: { ok: true, detail: '端口 34443 · 已匹配 1 个 Hub 页面', lastSync: { ok: true, port: 34443, targets: 1, mountedCount: 1, injectedCount: 0, errors: [] } },
      desktopEntry: { ok: true, detail: '已开启 CDP 调试参数' },
      daemon: { ok: true, detail: 'PID 1234 · 端口 45678' },
    },
  };

  const apiCalls = [];
  vm.runInNewContext(widgetSrc, win);
  const res = win.__agMountAutoHandoffWidget({
    configSig: 'sig-settings-1',
    bridgeUrl: 'http://127.0.0.1:45678',
    apiToken: 'tok-settings',
    consoleUrl: 'http://127.0.0.1:45678/?token=ui-settings',
    fetchFn: async (url, opts) => {
      apiCalls.push({ url, opts });
      if (url.endsWith('/api/doctor')) {
        return { status: 200, json: async () => doctorPayload };
      }
      if (url.endsWith('/api/config')) {
        const body = JSON.parse(opts.body);
        statusPayload.config = { ...statusPayload.config, ...body };
        return { status: 200, json: async () => ({ ok: true, config: statusPayload.config }) };
      }
      return { status: 200, json: async () => statusPayload };
    },
  });
  assert.equal(res.ok, true);
  assert.equal(win.__AG_AUTO_HANDOFF_WIDGET__.version, '1.2.0', 'default widget fallback version must be 1.2.0');
  await new Promise((r) => setTimeout(r, 15));

  // Verify style & sidebar tab mounted right after #ag-settings-nav-wrap
  const styleEl = doc.getElementById('ag-auto-handoff-settings-style');
  assert.ok(styleEl && styleEl.parentElement === doc.head, 'settings style must be injected into doc.head');
  assert.match(styleEl.textContent, /#ag-settings-nav-wrap \+ #ag-handoff-settings-nav-divider/);

  const navDivider = doc.getElementById('ag-handoff-settings-nav-divider');
  const navWrap = doc.getElementById('ag-handoff-settings-nav-wrap');
  const navBtn = doc.getElementById('ag-handoff-settings-nav-btn');
  assert.ok(navDivider && navWrap && navBtn, 'settings nav divider, wrap, and light-DOM button must mount');
  assert.equal(codexWrap.nextElementSibling, navDivider, 'divider must follow #ag-settings-nav-wrap');
  assert.equal(navDivider.nextElementSibling, navWrap, 'navWrap must follow divider');
  assert.equal(navBtn.getAttribute('data-testid'), 'settings-nav-item-AutoHandoff');
  assert.equal(navBtn.getAttribute('translate'), 'no');
  assert.match(navBtn.textContent, /自动续接/);
  assert.match(navBtn.textContent, /v1\.0\.0/);

  // Click #ag-handoff-settings-nav-btn -> opens our pane and closes Codex 主题
  navBtn.dispatchEvent({ type: 'click' });
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(dlg.getAttribute('data-ag-handoff-settings-open'), '1');
  assert.equal(rightPane.getAttribute('data-ag-handoff-right-pane'), '1');
  assert.equal(dlg.getAttribute('data-ag-codex-settings-open'), null, 'Codex settings flag must be cleared');
  assert.equal(win.__ag_settings_tab_open, false, 'Codex global tab state must be cleared');
  assert.equal(win.__ag_handoff_settings_tab_open, true);

  const pane = doc.getElementById('ag-auto-handoff-settings-pane');
  assert.ok(pane && pane.shadowRoot, 'settings pane must use open Shadow DOM');
  assert.equal(pane.parentElement, rightPane);
  const paneText = pane.shadowRoot.textContent;
  assert.match(paneText, /自动续接助手/);
  assert.match(paneText, /当前会话实时状态/);
  assert.match(paneText, /核心续接设置/);
  assert.match(paneText, /绿灯环境体检表 · 7 项/);
  assert.match(paneText, /最近交接记录/);
  assert.match(paneText, /11111111 → 22222222/);

  const docRows = pane.shadowRoot.querySelectorAll('.ah-doc-row');
  assert.equal(docRows.length, 7, 'doctor health table must render all 7 items');
  assert.ok(apiCalls.some((c) => c.url.endsWith('/api/doctor') && c.opts.headers['X-Handoff-Token'] === 'tok-settings'));

  // Save config via Settings Pane button -> POST /api/config
  const bgBtn = pane.shadowRoot
    .querySelectorAll('.ah-seg')
    .flatMap((s) => s.children)
    .find((b) => b.textContent === '后台静默创建');
  assert.ok(bgBtn, 'switchBehavior background segmented button must exist');
  bgBtn.dispatchEvent({ type: 'click' });
  await new Promise((r) => setTimeout(r, 15));
  const postCfgCall = apiCalls.find((c) => c.url.endsWith('/api/config') && c.opts.method === 'POST');
  assert.ok(postCfgCall, 'clicking config control must call POST /api/config');
  assert.equal(postCfgCall.opts.headers['X-Handoff-Token'], 'tok-settings');
  assert.equal(JSON.parse(postCfgCall.opts.body).switchBehavior, 'background');
  assert.equal(pane.shadowRoot.querySelector('.ah-sp-save-state').textContent, '已保存');

  // Mutual exclusion: clicking native sidebar button or Codex button closes our settings tab
  nativeBtn.dispatchEvent({ type: 'click' });
  assert.equal(dlg.getAttribute('data-ag-handoff-settings-open'), null, 'clicking native tab must close auto-handoff settings');
  assert.equal(win.__ag_handoff_settings_tab_open, false);

  navBtn.dispatchEvent({ type: 'click' });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(dlg.getAttribute('data-ag-handoff-settings-open'), '1');

  codexBtn.dispatchEvent({ type: 'click' });
  assert.equal(dlg.getAttribute('data-ag-handoff-settings-open'), null, 'clicking Codex 主题 button must close auto-handoff settings');

  // Hot-reload preservation: re-open tab -> destroy() cleans DOM/style/attrs while preserving __ag_handoff_settings_tab_open -> re-mount restores open state
  navBtn.dispatchEvent({ type: 'click' });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(win.__ag_handoff_settings_tab_open, true);

  win.__AG_AUTO_HANDOFF_WIDGET__.destroy();
  assert.equal(doc.getElementById('ag-auto-handoff-settings-style'), null, 'destroy must remove settings style');
  assert.equal(doc.getElementById('ag-handoff-settings-nav-wrap'), null, 'destroy must remove nav wrap');
  assert.equal(doc.getElementById('ag-auto-handoff-settings-pane'), null, 'destroy must remove settings pane');
  assert.equal(dlg.getAttribute('data-ag-handoff-settings-open'), null, 'destroy must clean open attribute');
  assert.equal(win.__ag_handoff_settings_tab_open, true, 'destroy must preserve __ag_handoff_settings_tab_open for hot-reload');

  win.__agMountAutoHandoffWidget({
    configSig: 'sig-settings-2',
    bridgeUrl: 'http://127.0.0.1:45678',
    apiToken: 'tok-settings',
    fetchFn: async (url) => ({
      status: 200,
      json: async () => (url.endsWith('/api/doctor') ? doctorPayload : statusPayload),
    }),
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(dlg.getAttribute('data-ag-handoff-settings-open'), '1', 'hot-reload mount must restore open Settings tab');
  assert.ok(doc.getElementById('ag-auto-handoff-settings-pane'), 'hot-reload mount must re-attach settings pane');
});

// ─── 8. UI Polish, Animated Switches, Model KPI, Credits & Disclaimer ───────

test('chatbar-widget.js renders animated .ah-switch toggles, 3-column KPI with model, and Card 5 credits & disclaimer in Shadow DOM', async () => {
  const widgetSrc = fs.readFileSync(WIDGET_PATH, 'utf8');
  const env = createMockDom({ withCodexPill: false });
  const { doc, win, MockNode } = env;

  // Build minimal Settings modal DOM
  const dlg = new MockNode('div');
  dlg.className = 'settings-modal-container';
  dlg.setAttribute('role', 'dialog');
  const splitRow = new MockNode('div');
  splitRow.className = 'relative flex w-full h-full';
  const sidebar = new MockNode('div');
  sidebar.setAttribute('data-testid', 'settings-sidebar');
  const listRoot = new MockNode('div');
  const firstNavGroup = new MockNode('div');
  const nativeBtn = new MockNode('button');
  nativeBtn.setAttribute('data-testid', 'settings-nav-item-Account');
  firstNavGroup.appendChild(nativeBtn);
  listRoot.appendChild(firstNavGroup);
  sidebar.appendChild(listRoot);
  const rightPane = new MockNode('div');
  splitRow.appendChild(sidebar);
  splitRow.appendChild(rightPane);
  dlg.appendChild(splitRow);
  doc.body.appendChild(dlg);

  const statusWithModel = {
    ok: true,
    config: {
      enabled: true,
      mode: 'auto',
      warnPercent: 70,
      handoffPercent: 85,
      countdownSec: 8,
      switchBehavior: 'navigate',
      maxChainDepth: 2,
      copyToClipboard: true,
      desktopNotify: true,
    },
    snapshot: {
      exists: true,
      percent: 64,
      usedTokens: 128000,
      maxTokens: 200000,
      stepCacheHitPercent: 93,
      sessionCacheHitPercent: 89,
      model: 'gemini-4-hydrogen-high',
    },
    decision: { phase: 'idle', countdownLeftSec: 0, chainDepth: 1, simulationActive: false },
    lineage: { chainDepth: 1, handoffNumber: 3 },
    recentHandoffs: [
      {
        oldConversationId: 'aaaa1111-0000-0000-0000-000000000000',
        newConversationId: 'bbbb2222-0000-0000-0000-000000000000',
        archivePath: '/tmp/h2.md',
        chainDepth: 1,
        handoffNumber: 3,
        title: '[续接 #3] 自动交接会话',
      },
      {
        oldConversationId: 'cccc3333-0000-0000-0000-000000000000',
        newConversationId: 'dddd4444-0000-0000-0000-000000000000',
        archivePath: '/tmp/legacy.md',
        chainDepth: 2,
      },
    ],
  };

  const postedPatches = [];
  vm.runInNewContext(widgetSrc, win);
  win.__agMountAutoHandoffWidget({
    configSig: 'sig-polish',
    bridgeUrl: 'http://127.0.0.1:45678',
    apiToken: 'tok-polish',
    fetchFn: async (url, opts) => {
      if (url.endsWith('/api/config') && opts && opts.method === 'POST') {
        const body = JSON.parse(opts.body);
        postedPatches.push(body);
        statusWithModel.config = { ...statusWithModel.config, ...body };
        return { status: 200, json: async () => ({ ok: true, config: statusWithModel.config }) };
      }
      if (url.endsWith('/api/doctor')) {
        return { status: 200, json: async () => ({ ok: true, checks: {} }) };
      }
      return { status: 200, json: async () => statusWithModel };
    },
  });
  await new Promise((r) => setTimeout(r, 15));

  // Popover: animated .ah-switch toggle + model display + hydrated metric rows
  const pill = doc.getElementById('ag-auto-handoff-pill');
  pill.shadowRoot.querySelector('.ah-pill-btn').dispatchEvent({ type: 'click' });
  const pop = doc.getElementById('ag-auto-handoff-popover');
  const popSwitch = pop.shadowRoot.querySelector('.ah-switch');
  assert.ok(popSwitch, 'popover must render sleek .ah-switch toggle');
  const popChk = popSwitch.querySelector('input');
  assert.ok(popChk && popChk.type === 'checkbox', '.ah-switch must wrap input[type="checkbox"]');
  const popMetricRows = pop.shadowRoot.querySelectorAll('.ah-metric-row').map((r) => r.textContent);
  assert.equal(popMetricRows.some((r) => r.endsWith('--')), false, 'hydrated popover rows must not end with --');
  assert.ok(popMetricRows.some((r) => r.includes('gemini-4-hydrogen-high')), 'popover should display snap.model');
  assert.ok(popMetricRows.some((r) => r.includes('续接 #3')), 'popover should display lineage.handoffNumber');

  // Toggle popover switch -> dispatches POST /api/config
  popChk.checked = false;
  popChk.dispatchEvent({ type: 'change' });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(postedPatches.some((p) => p.enabled === false), true);

  // Settings pane: 3-column KPI tiles, .ah-switch toggles, sequential #N + monospace history chip, Card 5 credits & disclaimer
  const navBtn = doc.getElementById('ag-handoff-settings-nav-btn');
  navBtn.dispatchEvent({ type: 'click' });
  await new Promise((r) => setTimeout(r, 15));

  const pane = doc.getElementById('ag-auto-handoff-settings-pane');
  const kpiTiles = pane.shadowRoot.querySelectorAll('.ah-kpi-tile');
  assert.equal(kpiTiles.length, 3, 'Settings pane Card 1 must render 3 KPI stat cards');
  const spSwitches = pane.shadowRoot.querySelectorAll('.ah-switch');
  assert.equal(spSwitches.length, 3, 'Settings pane Card 2 must render 3 animated .ah-switch toggles');
  const histNums = pane.shadowRoot.querySelectorAll('.ah-hist-num');
  assert.equal(histNums.length, 2, 'history items must display sequential handoff number chip (with chainDepth fallback)');
  assert.equal(histNums[0].textContent, '续接 #3');
  assert.equal(histNums[1].textContent, '续接 #2');
  const histChips = pane.shadowRoot.querySelectorAll('.ah-hist-chip');
  assert.equal(histChips.length, 2);
  assert.equal(histChips[0].textContent, 'aaaa1111 → bbbb2222');
  const histTitles = pane.shadowRoot.querySelectorAll('.ah-hist-title');
  assert.equal(histTitles.length, 1);
  assert.equal(histTitles[0].textContent, '[续接 #3] 自动交接会话');

  const paneText = pane.shadowRoot.textContent;
  assert.match(paneText, /gemini-4-hydrogen-high/);
  assert.match(paneText, /续接 #3 · 第 1 代/);
  assert.match(paneText, /Prefix 缓存命中/);
  assert.match(paneText, /接力与当前模型/);
  assert.match(paneText, /关于、致谢与免责声明/);
  assert.match(paneText, /Google Gemini & Antigravity/);
  assert.match(paneText, /antigravity-codex-theme/);
  assert.match(paneText, /Antigravity-Context-Window-Monitor/);
  assert.match(paneText, /antigravity-context-viewer/);
  assert.match(paneText, /antigravity-panel/);
  assert.match(paneText, /agy-powertools/);
  assert.match(paneText, /ctx-handoff-mod/);
  assert.match(paneText, /claude-auto-handoff/);
  assert.match(paneText, /handoff-compact/);
  assert.match(paneText, /catchup/);
  assert.match(paneText, /MIT License/);
  assert.match(paneText, /AS-IS/);
  assert.match(paneText, /127\.0\.0\.1/);
});

test('renderStandalonePanelHtml renders live telemetry overview, all required IDs, animated switches, model XSS escaping, credits & disclaimer', () => {
  const html = renderStandalonePanelHtml({
    port: 42345,
    token: 'tok-ui-polish',
    initialStatus: {
      config: {
        enabled: true,
        mode: 'auto',
        warnPercent: 72,
        handoffPercent: 86,
        countdownSec: 8,
        switchBehavior: 'navigate',
        maxChainDepth: 2,
        copyToClipboard: true,
        desktopNotify: true,
      },
      snapshot: {
        exists: true,
        conversationId: '12345678-1111-2222-3333-444444444444',
        percent: 58,
        usedTokens: 116000,
        maxTokens: 200000,
        stepCacheHitPercent: 94,
        sessionCacheHitPercent: 90,
        model: 'gemini-4-hydrogen-high<img src=x onerror=alert(1)>',
      },
      decision: { phase: 'idle', countdownLeftSec: 0, chainDepth: 1, simulationActive: false },
      lineage: { chainDepth: 1, handoffNumber: 4 },
      recentHandoffs: [
        {
          oldConversationId: '11111111-aaaa',
          newConversationId: '22222222-bbbb',
          archivePath: '/tmp/h.md',
          chainDepth: 1,
          handoffNumber: 4,
          title: '[续接 #4] <b>安全测试</b>',
        },
        {
          oldConversationId: '33333333-cccc',
          newConversationId: '44444444-dddd',
          archivePath: '/tmp/legacy.md',
          chainDepth: 2,
        },
      ],
    },
    doctorReport: {
      checks: {
        node: { ok: true, detail: 'v26.13.1' },
        daemon: { ok: true, detail: 'PID 999' },
      },
    },
  });

  // Zero external resources
  assert.doesNotMatch(html, /<script\s+src=/i);
  assert.doesNotMatch(html, /<link\s+[^>]*href=["']https?:/i);

  // Preserve all 20 required element IDs
  const requiredIds = [
    'cfg-enabled', 'cfg-mode', 'cfg-warn', 'cfg-handoff', 'cfg-countdown',
    'cfg-switch', 'cfg-chain', 'cfg-clip', 'cfg-notify', 'btn-save',
    'cfg-toast', 'act-cid', 'btn-sim', 'btn-copy', 'btn-trigger',
    'act-toast', 'btn-doctor', 'doctor-list', 'history-box', 'daemon-pill',
  ];
  for (const id of requiredIds) {
    assert.ok(html.includes(`id="${id}"`), `standalone panel must preserve element id="${id}"`);
  }

  // Telemetry overview, animated switch markup, sequential handoffNumber, XSS-escaped model & title, and credits/disclaimer footer
  assert.match(html, /实时会话遥测概览/);
  assert.match(html, /class="switch"/);
  assert.match(html, /续接 #4 · 第 1 代/);
  assert.match(html, /class="num-chip">续接 #4<\/span>/);
  assert.match(html, /class="num-chip">续接 #2<\/span>/);
  assert.match(html, /\[续接 #4\] &lt;b&gt;安全测试&lt;\/b&gt;/);
  assert.equal(html.includes('<b>安全测试</b>'), false, 'history title must be HTML-escaped');
  assert.match(html, /gemini-4-hydrogen-high&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.equal(html.includes('<img src=x onerror=alert(1)>'), false, 'model name must be HTML-escaped');
  assert.match(html, /开源致谢与社区灵感/);
  assert.match(html, /免责协议与隐私声明/);
  assert.match(html, /Google Gemini &amp; Antigravity/);
  assert.match(html, /antigravity-codex-theme/);
  assert.match(html, /Antigravity-Context-Window-Monitor/);
  assert.match(html, /ctx-handoff-mod/);
  assert.match(html, /MIT License/);
  assert.match(html, /AS-IS/);
  assert.match(html, /127\.0\.0\.1/);
});
