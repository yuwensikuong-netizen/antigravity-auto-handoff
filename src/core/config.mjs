import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  mode: 'auto',
  warnPercent: 75,
  handoffPercent: 85,
  countdownSec: 8,
  switchBehavior: 'navigate',
  maxChainDepth: 2,
  copyToClipboard: true,
  desktopNotify: true,
});

function clampFinite(value, min, max, fallback, { round = false } = {}) {
  if (
    typeof value === 'boolean' ||
    value === null ||
    value === undefined ||
    (typeof value === 'string' && value.trim() === '')
  ) {
    return fallback;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return fallback;
  }
  const bounded = Math.min(max, Math.max(min, num));
  return round ? Math.round(bounded) : bounded;
}

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
let sleepArray = null;

function sleepSync(ms) {
  if (ms <= 0) return;
  try {
    if (!sleepArray) {
      sleepArray = new Int32Array(new SharedArrayBuffer(4));
    }
    Atomics.wait(sleepArray, 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // Fallback busy wait only if SharedArrayBuffer is unavailable
    }
  }
}

/**
 * Atomically write UTF-8 text to targetPath via sibling temp file + rename.
 * Retries transient Windows EPERM/EBUSY/EACCES rename locks and always cleans up temp files.
 * @param {string} targetPath
 * @param {string} content
 * @param {{ mode?: number, maxAttempts?: number, renameSyncFn?: typeof fs.renameSync }} [options]
 */
export function atomicWriteFileSync(
  targetPath,
  content,
  { mode = 0o600, maxAttempts = 6, renameSyncFn = fs.renameSync } = {},
) {
  const dir = path.dirname(targetPath);
  const base = path.basename(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${base}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}`,
  );

  let renamed = false;
  try {
    fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode });
    const delays = [15, 30, 60, 100, 150];
    const attempts = Math.max(1, Number(maxAttempts) || 1);
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        renameSyncFn(tmpPath, targetPath);
        renamed = true;
        return;
      } catch (err) {
        if (!RETRYABLE_RENAME_CODES.has(err?.code) || attempt >= attempts) {
          throw err;
        }
        sleepSync(delays[Math.min(attempt - 1, delays.length - 1)]);
      }
    }
  } finally {
    if (!renamed) {
      try {
        fs.rmSync(tmpPath, { force: true });
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

/**
 * Normalize and enforce range invariants on a raw config object.
 * @param {Record<string, unknown>} raw
 */
export function normalizeConfig(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};

  const handoffPercent = clampFinite(src.handoffPercent, 10, 98, DEFAULT_CONFIG.handoffPercent);
  let warnPercent = clampFinite(src.warnPercent, 5, 95, DEFAULT_CONFIG.warnPercent);
  if (warnPercent > handoffPercent - 5) {
    warnPercent = Math.max(5, handoffPercent - 5);
  }

  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_CONFIG.enabled,
    mode: src.mode === 'auto' || src.mode === 'notify' ? src.mode : DEFAULT_CONFIG.mode,
    warnPercent,
    handoffPercent,
    countdownSec: clampFinite(src.countdownSec, 3, 60, DEFAULT_CONFIG.countdownSec, { round: true }),
    switchBehavior:
      src.switchBehavior === 'navigate' || src.switchBehavior === 'background'
        ? src.switchBehavior
        : DEFAULT_CONFIG.switchBehavior,
    maxChainDepth: clampFinite(src.maxChainDepth, 1, 10, DEFAULT_CONFIG.maxChainDepth, { round: true }),
    copyToClipboard:
      typeof src.copyToClipboard === 'boolean' ? src.copyToClipboard : DEFAULT_CONFIG.copyToClipboard,
    desktopNotify:
      typeof src.desktopNotify === 'boolean' ? src.desktopNotify : DEFAULT_CONFIG.desktopNotify,
  };
}

/**
 * Resolve runtime state directory for auto-handoff.
 * @param {string} [customHome]
 */
export function getDataDir(customHome) {
  if (typeof customHome === 'string' && customHome.trim()) {
    return path.join(customHome.trim(), '.gemini', 'antigravity', 'auto-handoff');
  }
  const envDir = process.env.AGY_HANDOFF_HOME;
  if (typeof envDir === 'string' && envDir.trim()) {
    return envDir.trim();
  }
  return path.join(os.homedir(), '.gemini', 'antigravity', 'auto-handoff');
}

/**
 * Load and normalize config.json, safely falling back to DEFAULT_CONFIG on error.
 * @param {string} [customHome]
 */
export function loadConfig(customHome) {
  const configPath = path.join(getDataDir(customHome), 'config.json');
  try {
    const rawText = fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(rawText);
    return normalizeConfig(parsed);
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

/**
 * Validate, merge, and atomically persist config patch via temp file + rename.
 * @param {Record<string, unknown>} patch
 * @param {string} [customHome]
 */
export function saveConfig(patch, customHome) {
  const dataDir = getDataDir(customHome);
  fs.mkdirSync(dataDir, { recursive: true });

  const current = loadConfig(customHome);
  const patchObj = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
  const next = normalizeConfig({ ...current, ...patchObj });

  const configPath = path.join(dataDir, 'config.json');
  atomicWriteFileSync(configPath, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
  return next;
}
