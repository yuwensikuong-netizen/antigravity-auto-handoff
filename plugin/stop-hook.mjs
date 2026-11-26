#!/usr/bin/env node
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

function readStdinSafe(timeoutMs = 300) {
  if (process.stdin.isTTY) {
    return Promise.resolve('');
  }
  return new Promise((resolve) => {
    const chunks = [];
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString('utf8'));
    };
    const timer = setTimeout(finish, timeoutMs);
    process.stdin.on('data', (chunk) => chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk));
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
    try {
      process.stdin.resume();
    } catch {
      finish();
    }
  });
}

function postNotifyStop(bridge, conversationId, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const port = Number(bridge?.port);
    const token = typeof bridge?.token === 'string' ? bridge.token : '';
    const host = typeof bridge?.host === 'string' && bridge.host.trim() ? bridge.host.trim() : '127.0.0.1';
    if (!Number.isSafeInteger(port) || port <= 0 || !token) {
      resolve();
      return;
    }

    const bodyObj = conversationId
      ? { action: 'notifyStop', conversationId }
      : { action: 'notifyStop' };
    const payload = JSON.stringify(bodyObj);

    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };

    const req = http.request(
      {
        hostname: host,
        port,
        path: '/api/action',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'X-Handoff-Token': token,
          Origin: `http://127.0.0.1:${port}`,
        },
        timeout: timeoutMs,
      },
      (res) => {
        res.resume();
        res.on('end', done);
      },
    );

    req.setTimeout(timeoutMs, () => {
      try {
        req.destroy();
      } catch {}
      done();
    });
    req.on('error', done);
    req.write(payload);
    req.end();
  });
}

async function main() {
  try {
    const rawStdin = await readStdinSafe(300);
    let conversationId = '';
    if (rawStdin && rawStdin.trim()) {
      try {
        const parsed = JSON.parse(rawStdin.replace(/^\uFEFF/, ''));
        const rawCid = parsed?.conversationId || parsed?.cid || '';
        if (typeof rawCid === 'string') {
          conversationId = rawCid.replace(/[^A-Za-z0-9_-]/g, '');
        }
      } catch {
        // Ignore malformed stdin payload
      }
    }

    const dataDir =
      (typeof process.env.AGY_HANDOFF_HOME === 'string' && process.env.AGY_HANDOFF_HOME.trim()) ||
      path.join(os.homedir(), '.gemini', 'antigravity', 'auto-handoff');
    const bridgePath = path.join(dataDir, 'bridge.json');

    if (fs.existsSync(bridgePath)) {
      const bridge = JSON.parse(fs.readFileSync(bridgePath, 'utf8').replace(/^\uFEFF/, ''));
      await postNotifyStop(bridge, conversationId, 1500);
    }
  } catch {
    // Always fail silently and return {}
  }

  process.stdout.on('error', () => process.exit(0));
  const exitGuard = setTimeout(() => process.exit(0), 200);
  if (typeof exitGuard.unref === 'function') exitGuard.unref();
  process.stdout.write('{}\n', () => {
    clearTimeout(exitGuard);
    process.exit(0);
  });
}

main();
