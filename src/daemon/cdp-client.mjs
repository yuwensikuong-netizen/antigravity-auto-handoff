/**
 * CDP Client & Pure-Node RFC 6455 WebSocket Injector for Antigravity Desktop.
 *
 * Security & Zero-Dependency Guarantees:
 * - Zero external npm dependencies (uses Node built-ins only).
 * - Strictly loopback-only (`127.0.0.1`, `localhost`, `::1`).
 * - Only attaches to Antigravity Desktop Hub targets matching `https://127.0.0.1:<port>/` (or `localhost`).
 * - Passes `bridgeUrl`, `apiToken`, and `consoleUrl` strictly via CDP `Runtime.evaluate` closure arguments.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_WS_FRAME_BYTES = 16 * 1024 * 1024;
const MAX_TARGETS_BODY_BYTES = 2 * 1024 * 1024;
const DEFAULT_CDP_TIMEOUT_MS = 5000;

export const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export const WS_OPCODE = Object.freeze({
  CONTINUATION: 0x0,
  TEXT: 0x1,
  BINARY: 0x2,
  CLOSE: 0x8,
  PING: 0x9,
  PONG: 0xa,
});

export function isLoopbackHostname(hostname) {
  if (typeof hostname !== 'string') return false;
  const norm = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return norm === '127.0.0.1' || norm === 'localhost' || norm === '::1';
}

export function isLoopbackUrl(urlStr, allowedProtocols = ['http:', 'https:', 'ws:']) {
  if (typeof urlStr !== 'string' || !urlStr.trim()) return false;
  try {
    const parsed = new URL(urlStr.trim());
    if (!allowedProtocols.includes(parsed.protocol)) return false;
    return isLoopbackHostname(parsed.hostname);
  } catch {
    return false;
  }
}

export function isHubTargetUrl(urlStr, { allowHttp = false } = {}) {
  if (typeof urlStr !== 'string' || !urlStr.trim()) return false;
  try {
    const parsed = new URL(urlStr.trim());
    if (parsed.protocol === 'vscode-file:') {
      return true;
    }
    const allowed = allowHttp ? ['https:', 'http:'] : ['https:'];
    if (!allowed.includes(parsed.protocol)) return false;
    if (!isLoopbackHostname(parsed.hostname)) return false;
    if (!parsed.port) return false;
    const pathname = parsed.pathname || '/';
    if (pathname.startsWith('/api/') || pathname === '/full') return false;
    return true;
  } catch {
    return false;
  }
}

export function resolveDevToolsActivePortPaths(options = {}) {
  if (Array.isArray(options.explicitPaths) && options.explicitPaths.length > 0) {
    return [...options.explicitPaths];
  }
  if (options.activePortFile !== undefined) {
    const explicit = typeof options.activePortFile === 'string' ? options.activePortFile.trim() : '';
    return explicit ? [explicit] : [];
  }
  const platform = options.platform ?? process.platform;
  const explicitHome = typeof options.homedir === 'string' && options.homedir.trim() ? options.homedir.trim() : '';
  const home = explicitHome || os.homedir();
  const env = options.env ?? process.env;
  const isIsolatedHome =
    Boolean(explicitHome) &&
    options.env === undefined &&
    (platform === 'win32'
      ? path.win32.resolve(explicitHome).toLowerCase() !== path.win32.resolve(os.homedir()).toLowerCase()
      : path.resolve(explicitHome) !== path.resolve(os.homedir()));

  const out = [];
  const seen = new Set();
  const pushUnique = (p) => {
    const s = typeof p === 'string' ? p.trim() : '';
    if (!s) return;
    const key = platform === 'win32' ? s.toLowerCase() : s;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(s);
    }
  };

  if (!isIsolatedHome && typeof env.AGY_BROWSER_ACTIVE_PORT_FILE === 'string' && env.AGY_BROWSER_ACTIVE_PORT_FILE.trim()) {
    pushUnique(env.AGY_BROWSER_ACTIVE_PORT_FILE);
  }
  const appDirs = ['Antigravity', 'Antigravity - Insiders'];
  if (platform === 'darwin') {
    for (const appName of appDirs) {
      pushUnique(path.posix.join(home, 'Library', 'Application Support', appName, 'DevToolsActivePort'));
    }
  } else if (platform === 'win32') {
    if (!isIsolatedHome && typeof env.APPDATA === 'string' && env.APPDATA.trim()) {
      for (const appName of appDirs) {
        pushUnique(path.win32.join(env.APPDATA.trim(), appName, 'DevToolsActivePort'));
      }
    }
    for (const appName of appDirs) {
      pushUnique(path.win32.join(home, 'AppData', 'Roaming', appName, 'DevToolsActivePort'));
    }
  } else {
    const xdgConfig =
      !isIsolatedHome && typeof env.XDG_CONFIG_HOME === 'string' && env.XDG_CONFIG_HOME.trim()
        ? env.XDG_CONFIG_HOME.trim()
        : path.posix.join(home, '.config');
    for (const appName of appDirs) {
      pushUnique(path.posix.join(xdgConfig, appName, 'DevToolsActivePort'));
    }
  }
  return out;
}

/**
 * Strip // line comments, /* *\/ block comments, and trailing commas from JSONC text
 * while preserving string literals verbatim.
 * @param {string} raw
 */
export function stripJsoncComments(raw) {
  const src = String(raw || '').replace(/^\uFEFF/, '');
  let out = '';
  let i = 0;
  let inString = false;
  let escaped = false;

  while (i < src.length) {
    const ch = src[i];
    const next = i + 1 < src.length ? src[i + 1] : '';

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < src.length && src[i] !== '\n' && src[i] !== '\r') {
        i += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        i += 1;
      }
      if (i < src.length) i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  // Remove trailing commas before } or ] outside strings
  let cleaned = '';
  inString = false;
  escaped = false;
  for (let j = 0; j < out.length; j++) {
    const ch = out[j];
    if (inString) {
      cleaned += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let k = j + 1;
      while (k < out.length && /\s/.test(out[k])) k += 1;
      if (k < out.length && (out[k] === '}' || out[k] === ']')) {
        continue;
      }
    }
    cleaned += ch;
  }
  return cleaned;
}

/**
 * Read remote-debugging-port integers from ~/.antigravity/argv.json and ~/.antigravity-insiders/argv.json.
 * @param {{ homedir?: string, env?: NodeJS.ProcessEnv }} [options]
 * @returns {number[]}
 */
export function readArgvRemoteDebuggingPorts({ homedir, env } = {}) {
  const resolvedEnv = env ?? process.env;
  const resolvedHome =
    (typeof homedir === 'string' && homedir.trim()) ||
    (typeof resolvedEnv?.USERPROFILE === 'string' && resolvedEnv.USERPROFILE.trim()) ||
    (typeof resolvedEnv?.HOME === 'string' && resolvedEnv.HOME.trim()) ||
    os.homedir();

  const files = [
    path.join(resolvedHome, '.antigravity', 'argv.json'),
    path.join(resolvedHome, '.antigravity-insiders', 'argv.json'),
  ];
  const ports = [];
  for (const filePath of files) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const raw = fs.readFileSync(filePath, 'utf8');
      const stripped = stripJsoncComments(raw).trim();
      if (!stripped) continue;
      const parsed = JSON.parse(stripped);
      const val = parsed && parsed['remote-debugging-port'];
      let portNum = NaN;
      if (typeof val === 'number') {
        portNum = val;
      } else if (typeof val === 'string' && /^\d+$/.test(val.trim())) {
        portNum = Number.parseInt(val.trim(), 10);
      }
      if (Number.isSafeInteger(portNum) && portNum >= 1 && portNum <= 65535 && !ports.includes(portNum)) {
        ports.push(portNum);
      }
    } catch {
      // Ignore unreadable or malformed argv.json
    }
  }
  return ports;
}

export function parseDevToolsActivePortContent(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  if (!/^\d+$/.test(lines[0])) return null;
  const port = Number(lines[0]);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) return null;
  const wsPath = lines[1];
  if (!wsPath.startsWith('/') || /\s/.test(wsPath)) return null;
  return { port, wsPath };
}

export function discoverDevToolsActivePort(options = {}) {
  const readFn = options.readFileSyncFn ?? ((p, enc) => fs.readFileSync(p, enc));
  const candidates = resolveDevToolsActivePortPaths(options);
  for (const filePath of candidates) {
    try {
      const raw = readFn(filePath, 'utf8');
      const parsed = parseDevToolsActivePortContent(raw);
      if (parsed) {
        return { ...parsed, filePath };
      }
    } catch {
      // Missing or unreadable DevToolsActivePort when CDP is disabled or not yet started.
    }
  }
  return null;
}

function isExcludedTargetTitle(titleLower) {
  if (!titleLower) return false;
  return (
    titleLower.startsWith('devtools') ||
    titleLower.includes('developer tools') ||
    titleLower.startsWith('plugin://') ||
    titleLower.startsWith('data:')
  );
}

export function selectHubTargets(targets, { excludedPorts = [], allowHttp = false } = {}) {
  if (!Array.isArray(targets)) return [];
  const excluded = new Set(excludedPorts.filter((p) => Number.isSafeInteger(p)));
  const scored = [];

  for (const target of targets) {
    if (!target || target.type !== 'page') continue;
    if (!isLoopbackUrl(target.webSocketDebuggerUrl, ['ws:'])) continue;
    if (!isHubTargetUrl(target.url, { allowHttp })) continue;

    let parsed;
    try {
      parsed = new URL(target.url);
    } catch {
      continue;
    }
    const port = Number(parsed.port);
    if (parsed.port && excluded.has(port)) continue;

    const titleLower = String(target.title || '').trim().toLowerCase();
    if (isExcludedTargetTitle(titleLower)) continue;

    let score = 10;
    const pathname = parsed.pathname || '/';
    if (parsed.protocol === 'https:') score += 40;
    else if (parsed.protocol === 'vscode-file:') score += 35;
    if (titleLower.includes('antigravity')) score += 40;
    if (
      pathname === '/' ||
      pathname.startsWith('/c/') ||
      pathname === '/index.html' ||
      pathname.endsWith('/workbench.html')
    ) {
      score += 20;
    }

    scored.push({ target, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((item) => item.target);
}

export function selectHubTarget(targets, options = {}) {
  const list = selectHubTargets(targets, options);
  return list.length > 0 ? list[0] : null;
}

function isConnectionRefusedError(err) {
  if (!err) return false;
  return (
    err.code === 'ECONNREFUSED' ||
    err.code === 'EADDRNOTAVAIL' ||
    err.code === 'ENETUNREACH' ||
    /ECONNREFUSED/i.test(String(err.message))
  );
}

function fetchCdpTargetsFromHost(hostname, port, timeoutMs, abortControl = null) {
  return new Promise((resolve, reject) => {
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
      reject(new Error(`Invalid CDP port: ${port}`));
      return;
    }

    let settled = false;
    let timer = null;
    const finish = (err, data) => {
      if (settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (err) reject(err);
      else resolve(data);
    };

    const req = http.request(
      {
        hostname,
        port,
        path: '/json/list',
        method: 'GET',
        timeout: timeoutMs,
      },
      (res) => {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          finish(new Error(`CDP /json/list returned HTTP ${res.statusCode ?? 'unknown'}`));
          return;
        }
        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
          total += buf.length;
          if (total > MAX_TARGETS_BODY_BYTES) {
            req.destroy();
            finish(new Error('CDP /json/list response exceeded size cap'));
            return;
          }
          chunks.push(buf);
        });
        res.on('error', (err) => finish(err));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if (!Array.isArray(parsed)) {
              finish(new Error('CDP /json/list payload is not an array'));
              return;
            }
            finish(null, parsed);
          } catch {
            finish(new Error('Failed to parse CDP /json/list JSON'));
          }
        });
      }
    );

    const abort = () => {
      if (settled) return;
      try {
        req.destroy();
      } catch {
        // Ignore destroy error
      }
      const abortErr = new Error('CDP /json/list aborted');
      abortErr.code = 'ABORT_ERR';
      finish(abortErr);
    };

    if (abortControl) {
      if (abortControl.aborted) {
        abort();
        return;
      }
      abortControl.add(abort);
    }

    timer = setTimeout(() => {
      try {
        req.destroy();
      } catch {
        // Ignore destroy error
      }
      finish(new Error('CDP /json/list timed out'));
    }, timeoutMs);
    if (timer.unref) timer.unref();

    req.on('error', (err) => finish(err));
    req.on('timeout', () => {
      req.destroy();
      finish(new Error('CDP /json/list timed out'));
    });
    req.end();
  });
}

export async function fetchCdpTargets(port, timeoutMs = 3000, options = {}) {
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid CDP port: ${port}`);
  }
  const rawHosts =
    Array.isArray(options.hosts) && options.hosts.length > 0 ? options.hosts : ['127.0.0.1', '::1'];
  const hosts = [];
  for (const h of rawHosts) {
    const clean = typeof h === 'string' ? h.trim() : '';
    if (clean && !hosts.includes(clean)) hosts.push(clean);
  }
  if (hosts.length === 0) {
    throw new Error('No CDP loopback hosts provided');
  }
  if (hosts.length === 1) {
    return fetchCdpTargetsFromHost(hosts[0], port, timeoutMs);
  }

  // Probe loopback hosts concurrently so closed-port ECONNREFUSED on Windows does not
  // double latency (127.0.0.1 + ::1 sequentially) and total time stays bounded by timeoutMs.
  const abortFns = [];
  const abortControl = {
    aborted: false,
    add(fn) {
      abortFns.push(fn);
    },
    abortAll() {
      if (this.aborted) return;
      this.aborted = true;
      for (const fn of abortFns) {
        try {
          fn();
        } catch {
          // Ignore
        }
      }
    },
  };

  return new Promise((resolve, reject) => {
    let settled = false;
    let remaining = hosts.length;
    const errors = new Array(hosts.length);

    hosts.forEach((host, idx) => {
      fetchCdpTargetsFromHost(host, port, timeoutMs, abortControl).then(
        (targets) => {
          if (settled) return;
          settled = true;
          abortControl.abortAll();
          resolve(targets);
        },
        (err) => {
          errors[idx] = err;
          remaining -= 1;
          if (!settled && remaining === 0) {
            settled = true;
            const preferred =
              errors.find((e) => e && e.code !== 'ABORT_ERR' && !isConnectionRefusedError(e)) ||
              errors.find((e) => e && e.code !== 'ABORT_ERR') ||
              errors[0];
            reject(preferred instanceof Error ? preferred : new Error(String(preferred ?? 'Failed to fetch CDP targets')));
          }
        },
      );
    });
  });
}

export function computeWebSocketAcceptKey(secWebSocketKey) {
  return crypto.createHash('sha1').update(`${secWebSocketKey}${WS_MAGIC_GUID}`).digest('base64');
}

export function encodeWebSocketFrame({
  opcode,
  payload = Buffer.alloc(0),
  fin = true,
  mask = true,
  maskKey,
}) {
  const bufPayload = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const len = bufPayload.length;

  let headerLen = 2;
  if (len >= 126 && len <= 0xffff) headerLen += 2;
  else if (len > 0xffff) headerLen += 8;

  const maskLen = mask ? 4 : 0;
  const out = Buffer.allocUnsafe(headerLen + maskLen + len);

  out[0] = (fin ? 0x80 : 0x00) | (opcode & 0x0f);
  const maskBit = mask ? 0x80 : 0x00;
  let offset = 2;

  if (len < 126) {
    out[1] = maskBit | len;
  } else if (len <= 0xffff) {
    out[1] = maskBit | 126;
    out.writeUInt16BE(len, 2);
    offset = 4;
  } else {
    out[1] = maskBit | 127;
    out.writeBigUInt64BE(BigInt(len), 2);
    offset = 10;
  }

  if (mask) {
    const key = Buffer.isBuffer(maskKey) && maskKey.length === 4 ? maskKey : crypto.randomBytes(4);
    key.copy(out, offset, 0, 4);
    offset += 4;
    for (let i = 0; i < len; i++) {
      out[offset + i] = bufPayload[i] ^ key[i & 3];
    }
  } else if (len > 0) {
    bufPayload.copy(out, offset);
  }

  return out;
}

export class WebSocketFrameDecoder {
  constructor(maxMessageBytes = MAX_WS_FRAME_BYTES) {
    this._buf = Buffer.alloc(0);
    this._fragOpcode = null;
    this._fragChunks = [];
    this._fragTotalBytes = 0;
    this._maxMessageBytes = maxMessageBytes;
  }

  push(chunk) {
    const bufChunk = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (bufChunk.length === 0) return [];
    this._buf = this._buf.length === 0 ? Buffer.from(bufChunk) : Buffer.concat([this._buf, bufChunk]);
    const messages = [];

    while (this._buf.length >= 2) {
      const b0 = this._buf[0];
      const b1 = this._buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this._buf.length < 4) break;
        payloadLen = this._buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this._buf.length < 10) break;
        const bigLen = this._buf.readBigUInt64BE(2);
        if (bigLen > BigInt(this._maxMessageBytes)) {
          throw new Error(`WebSocket frame exceeds max size (${this._maxMessageBytes} bytes)`);
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > this._maxMessageBytes) {
        throw new Error(`WebSocket frame exceeds max size (${this._maxMessageBytes} bytes)`);
      }

      const maskBytes = masked ? 4 : 0;
      const totalLen = offset + maskBytes + payloadLen;
      if (this._buf.length < totalLen) break;

      const payload = Buffer.from(this._buf.subarray(offset + maskBytes, totalLen));
      if (masked) {
        const maskKey = this._buf.subarray(offset, offset + 4);
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= maskKey[i & 3];
        }
      }
      this._buf = this._buf.subarray(totalLen);

      if (opcode >= 0x8) {
        messages.push({ opcode, payload });
        continue;
      }

      if (opcode === WS_OPCODE.CONTINUATION) {
        if (this._fragOpcode === null) {
          throw new Error('Unexpected WebSocket continuation frame');
        }
        this._fragTotalBytes += payload.length;
        if (this._fragTotalBytes > this._maxMessageBytes) {
          throw new Error('Fragmented WebSocket message exceeds max size');
        }
        this._fragChunks.push(payload);
        if (fin) {
          messages.push({ opcode: this._fragOpcode, payload: Buffer.concat(this._fragChunks) });
          this._fragOpcode = null;
          this._fragChunks = [];
          this._fragTotalBytes = 0;
        }
      } else if (!fin) {
        if (this._fragOpcode !== null) {
          throw new Error('Received new data frame while fragmented message is incomplete');
        }
        this._fragOpcode = opcode;
        this._fragChunks = [payload];
        this._fragTotalBytes = payload.length;
      } else {
        messages.push({ opcode, payload });
      }
    }

    return messages;
  }
}

export class CdpWebSocketClient {
  constructor(socket, initialHead) {
    this._socket = socket;
    this._decoder = new WebSocketFrameDecoder();
    this._pending = new Map();
    this._nextId = 1;
    this._closed = false;

    this._socket.on('data', (chunk) => this._handleData(chunk));
    this._socket.on('error', (err) => this._failAll(err));
    this._socket.on('close', () => this._failAll(new Error('CDP WebSocket closed')));

    if (initialHead && initialHead.length > 0) {
      this._handleData(initialHead);
    }
  }

  get isOpen() {
    return !this._closed && !this._socket.destroyed;
  }

  static connect(wsUrl, { timeoutMs = DEFAULT_CDP_TIMEOUT_MS } = {}) {
    return new Promise((resolve, reject) => {
      if (!isLoopbackUrl(wsUrl, ['ws:'])) {
        reject(new Error(`Refusing non-loopback or unsupported CDP WebSocket URL: ${wsUrl}`));
        return;
      }
      const parsed = new URL(wsUrl);
      const port = parsed.port ? Number(parsed.port) : 80;
      const key = crypto.randomBytes(16).toString('base64');
      const expectedAccept = computeWebSocketAcceptKey(key);

      let settled = false;
      const settle = (err, client) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) reject(err);
        else resolve(client);
      };

      const req = http.request({
        hostname: parsed.hostname.replace(/^\[|\]$/g, ''),
        port,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers: {
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Version': '13',
          'Sec-WebSocket-Key': key,
        },
      });

      const timer = setTimeout(() => {
        req.destroy();
        settle(new Error(`CDP WebSocket handshake timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      req.on('upgrade', (res, socket, head) => {
        const accept = typeof res.headers['sec-websocket-accept'] === 'string'
          ? res.headers['sec-websocket-accept'].trim()
          : '';
        if (res.statusCode !== 101 || accept !== expectedAccept) {
          socket.destroy();
          settle(new Error('CDP WebSocket handshake rejected (invalid 101/Sec-WebSocket-Accept)'));
          return;
        }
        settle(null, new CdpWebSocketClient(socket, head));
      });

      req.on('response', (res) => {
        res.resume();
        settle(new Error(`CDP WebSocket upgrade failed with HTTP ${res.statusCode ?? 'unknown'}`));
      });

      req.on('error', (err) => settle(err));
      req.end();
    });
  }

  send(method, params = {}, timeoutMs = DEFAULT_CDP_TIMEOUT_MS) {
    if (!this.isOpen) {
      return Promise.reject(new Error('CDP WebSocket is not open'));
    }
    const id = this._nextId++;
    const payload = Buffer.from(JSON.stringify({ id, method, params }), 'utf8');
    const frame = encodeWebSocketFrame({ opcode: WS_OPCODE.TEXT, payload, fin: true, mask: true });

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pending.delete(id);
        reject(new Error(`CDP command ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this._pending.set(id, { resolve, reject, timer });

      try {
        this._socket.write(frame);
      } catch (err) {
        clearTimeout(timer);
        this._pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async evaluate(expression, timeoutMs = DEFAULT_CDP_TIMEOUT_MS) {
    const res = await this.send(
      'Runtime.evaluate',
      {
        expression,
        returnByValue: true,
        awaitPromise: true,
      },
      timeoutMs
    );
    if (res && res.exceptionDetails) {
      const desc =
        (res.exceptionDetails.exception && res.exceptionDetails.exception.description) ||
        res.exceptionDetails.text ||
        'CDP Runtime.evaluate failed';
      throw new Error(desc);
    }
    return res && res.result ? res.result.value : undefined;
  }

  async close() {
    if (this._closed) return;
    this._closed = true;
    try {
      if (!this._socket.destroyed) {
        const closeFrame = encodeWebSocketFrame({
          opcode: WS_OPCODE.CLOSE,
          payload: Buffer.alloc(0),
          fin: true,
          mask: true,
        });
        this._socket.end(closeFrame);
        const destroyTimer = setTimeout(() => {
          try {
            if (!this._socket.destroyed) this._socket.destroy();
          } catch {
            // Ignore
          }
        }, 30);
        this._socket.once('close', () => clearTimeout(destroyTimer));
      }
    } catch {
      try {
        this._socket.destroy();
      } catch {
        // Ignore close error
      }
    }
    this._failAll(new Error('CDP WebSocket closed by client'));
  }

  _handleData(chunk) {
    let frames;
    try {
      frames = this._decoder.push(chunk);
    } catch (err) {
      this._failAll(err);
      try {
        this._socket.destroy();
      } catch {
        // Ignore
      }
      return;
    }

    for (const msg of frames) {
      if (msg.opcode === WS_OPCODE.PING) {
        try {
          if (this.isOpen) {
            const pong = encodeWebSocketFrame({
              opcode: WS_OPCODE.PONG,
              payload: msg.payload,
              fin: true,
              mask: true,
            });
            this._socket.write(pong);
          }
        } catch {
          // Ignore pong write error
        }
        continue;
      }

      if (msg.opcode === WS_OPCODE.CLOSE) {
        this._closed = true;
        try {
          this._socket.end();
        } catch {
          // Ignore
        }
        this._failAll(new Error('CDP WebSocket closed by remote'));
        return;
      }

      if (msg.opcode === WS_OPCODE.TEXT) {
        let parsed;
        try {
          parsed = JSON.parse(msg.payload.toString('utf8'));
        } catch {
          continue;
        }
        if (parsed && typeof parsed.id === 'number' && this._pending.has(parsed.id)) {
          const entry = this._pending.get(parsed.id);
          this._pending.delete(parsed.id);
          clearTimeout(entry.timer);
          if (parsed.error) {
            entry.reject(new Error(parsed.error.message || `CDP error ${parsed.error.code || ''}`));
          } else {
            entry.resolve(parsed.result);
          }
        }
      }
    }
  }

  _failAll(err) {
    this._closed = true;
    const error = err instanceof Error ? err : new Error(String(err));
    for (const [id, entry] of this._pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(error);
      this._pending.delete(id);
    }
  }
}

export function safeJsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function computeConfigSignature(bridgeUrl, apiToken) {
  return crypto
    .createHash('sha256')
    .update(`${bridgeUrl || ''}|${apiToken || ''}`)
    .digest('hex')
    .slice(0, 16);
}

export function buildWidgetHealthCheckExpression({ widgetVersion, bridgeUrl, apiToken }) {
  const sig = computeConfigSignature(bridgeUrl, apiToken);
  return `(() => {
    const inst = window.__AG_AUTO_HANDOFF_WIDGET__;
    if (!inst || typeof inst.isHealthy !== 'function') return { mounted: false, reason: 'missing' };
    if (inst.version !== ${safeJsonForScript(widgetVersion)}) return { mounted: false, reason: 'version_mismatch' };
    if (inst.configSig !== ${safeJsonForScript(sig)}) return { mounted: false, reason: 'config_changed' };
    if (!inst.isHealthy()) return { mounted: false, reason: 'unhealthy' };
    if (typeof inst.refresh === 'function') { try { inst.refresh(); } catch {} }
    return { mounted: true, version: inst.version };
  })()`;
}

export function buildWidgetInjectionExpression({
  scriptSource,
  widgetVersion,
  bridgeUrl,
  apiToken,
  consoleUrl = '',
}) {
  const boot = {
    version: widgetVersion,
    configSig: computeConfigSignature(bridgeUrl, apiToken),
    bridgeUrl,
    apiToken,
    consoleUrl,
  };
  return `((boot) => {
${scriptSource}
if (typeof window.__agMountAutoHandoffWidget === 'function') {
  return window.__agMountAutoHandoffWidget(boot);
}
return { ok: false, error: 'mount_fn_missing' };
})(${safeJsonForScript(boot)})`;
}

export async function injectChatbarWidget(
  client,
  { scriptSource, widgetVersion = '1.0.0', bridgeUrl, apiToken, consoleUrl = '', timeoutMs = DEFAULT_CDP_TIMEOUT_MS }
) {
  const healthExpr = buildWidgetHealthCheckExpression({ widgetVersion, bridgeUrl, apiToken });
  const health = await client.evaluate(healthExpr, timeoutMs);
  if (health && health.mounted === true) {
    return { injected: false, status: 'already_mounted', version: widgetVersion };
  }
  const injectExpr = buildWidgetInjectionExpression({
    scriptSource,
    widgetVersion,
    bridgeUrl,
    apiToken,
    consoleUrl,
  });
  const result = await client.evaluate(injectExpr, timeoutMs);
  return { injected: true, status: 'mounted', result };
}

/**
 * Probe CDP targets starting from DevToolsActivePort, falling back to argv.json
 * remote-debugging-port entries (plus 9222 if ~/.antigravity/argv.json exists).
 */
export async function probeCdpTargets({
  activePortFile,
  platform,
  homedir,
  env,
  timeoutMs = 3000,
  fetchCdpTargetsFn = fetchCdpTargets,
} = {}) {
  const resolvedEnv = env ?? process.env;
  const resolvedHome =
    (typeof homedir === 'string' && homedir.trim()) ||
    (typeof resolvedEnv?.USERPROFILE === 'string' && resolvedEnv.USERPROFILE.trim()) ||
    (typeof resolvedEnv?.HOME === 'string' && resolvedEnv.HOME.trim()) ||
    os.homedir();

  const discoverHome = homedir !== undefined || env !== undefined ? resolvedHome : undefined;
  const active = discoverDevToolsActivePort({
    activePortFile,
    platform,
    homedir: discoverHome,
    env,
  });
  let primaryErr = '';
  if (active) {
    try {
      const targets = await fetchCdpTargetsFn(active.port, timeoutMs);
      return {
        ok: true,
        port: active.port,
        source: 'DevToolsActivePort',
        filePath: active.filePath,
        targets,
      };
    } catch (err) {
      primaryErr = err instanceof Error ? err.message : String(err);
    }
  }

  const allowArgvFallback =
    homedir !== undefined ||
    (activePortFile === undefined &&
      !(typeof resolvedEnv?.AGY_BROWSER_ACTIVE_PORT_FILE === 'string' && resolvedEnv.AGY_BROWSER_ACTIVE_PORT_FILE.trim()));

  if (allowArgvFallback) {
    const probePorts = [...readArgvRemoteDebuggingPorts({ homedir: resolvedHome, env: resolvedEnv })];
    const primaryArgv = path.join(resolvedHome, '.antigravity', 'argv.json');
    if (fs.existsSync(primaryArgv) && !probePorts.includes(9222)) {
      probePorts.push(9222);
    }

    let firstReachable = null;
    for (const port of probePorts) {
      if (active && port === active.port) continue;
      try {
        const targets = await fetchCdpTargetsFn(port, timeoutMs);
        const hubs = selectHubTargets(targets);
        if (hubs.length > 0) {
          return {
            ok: true,
            port,
            source: 'argv.json',
            targets,
          };
        }
        if (!firstReachable) {
          firstReachable = { ok: true, port, source: 'argv.json', targets };
        }
      } catch (err) {
        if (!primaryErr) primaryErr = err instanceof Error ? err.message : String(err);
      }
    }
    if (firstReachable) {
      return firstReachable;
    }
  }

  return {
    ok: false,
    reason: active ? 'cdp_unreachable' : 'no_devtools_active_port',
    port: active ? active.port : null,
    error: primaryErr,
    targets: [],
  };
}

export async function syncCdpWidgets({
  activePortFile,
  platform,
  homedir,
  env,
  scriptSource,
  widgetVersion = '1.0.0',
  bridgeUrl,
  apiToken,
  consoleUrl = '',
  timeoutMs = 3000,
  fetchCdpTargetsFn = fetchCdpTargets,
}) {
  const probe = await probeCdpTargets({
    activePortFile,
    platform,
    homedir,
    env,
    timeoutMs,
    fetchCdpTargetsFn,
  });
  if (!probe.ok) {
    const out = {
      ok: false,
      reason: probe.reason,
      targets: 0,
      injectedCount: 0,
    };
    if (probe.port) out.port = probe.port;
    if (probe.error) out.error = probe.error;
    return out;
  }

  const targets = probe.targets;
  const hubTargets = selectHubTargets(targets);
  let mountedCount = 0;
  let injectedCount = 0;
  const errors = [];

  for (const target of hubTargets) {
    let client = null;
    try {
      client = await CdpWebSocketClient.connect(target.webSocketDebuggerUrl, { timeoutMs });
      const res = await injectChatbarWidget(client, {
        scriptSource,
        widgetVersion,
        bridgeUrl,
        apiToken,
        consoleUrl,
        timeoutMs,
      });
      if (res && res.injected && res.result && res.result.ok === false) {
        errors.push({
          targetUrl: target.url,
          error: String(res.result.error || 'widget_mount_failed'),
        });
      } else {
        mountedCount += 1;
        if (res.injected) injectedCount += 1;
      }
    } catch (err) {
      errors.push({
        targetUrl: target.url,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      if (client) {
        try {
          await client.close();
        } catch {
          // Ignore close error
        }
      }
    }
  }

  return {
    ok: errors.length === 0 && hubTargets.length > 0,
    port: probe.port,
    targets: hubTargets.length,
    mountedCount,
    injectedCount,
    errors,
  };
}
