import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFileSync } from './config.mjs';

const STALE_LOCK_MS = 120 * 1000;
const CANCEL_COOLDOWN_MS = 5 * 60 * 1000;
const MIN_HEADROOM_TOKENS = 40_000;
const WINDOWS_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const LEADING_HANDOFF_PREFIX_RE = /^\[\s*续接(?:\s*[#＃]\s*(\d+))?\s*\]\s*/;

/**
 * Strip repeated leading `[续接]` / `[续接 #N]` / `[续接#N]` prefixes to recover `baseTitle`
 * and extract `titleNumber` (`N` from numbered prefix, `1` for a single legacy `[续接]`,
 * count of repeated legacy prefixes if greater, or `0` when no prefix exists).
 */
export function parseHandoffTitle(rawTitle) {
  let rest = String(rawTitle || '').trim();
  let prefixCount = 0;
  let maxNumber = 0;
  while (rest) {
    const match = rest.match(LEADING_HANDOFF_PREFIX_RE);
    if (!match) break;
    prefixCount += 1;
    const parsed = match[1] ? Number.parseInt(match[1], 10) : 0;
    if (Number.isFinite(parsed) && parsed > maxNumber) {
      maxNumber = parsed;
    }
    rest = rest.slice(match[0].length).trim();
  }
  return {
    baseTitle: rest,
    titleNumber: Math.max(maxNumber, prefixCount),
  };
}

/**
 * Format a monotonically numbered handoff conversation title without ever accumulating
 * duplicate `[续接] [续接]` prefixes.
 */
export function formatHandoffTitle(rawTitle, handoffNumber) {
  const { baseTitle } = parseHandoffTitle(rawTitle);
  const num =
    Number.isFinite(Number(handoffNumber)) && Number(handoffNumber) > 0
      ? Math.floor(Number(handoffNumber))
      : 1;
  return `[续接 #${num}] ${baseTitle || '自动交接会话'}`;
}

function sanitizeCid(cid) {
  const safe = String(cid || '').replace(/[^a-zA-Z0-9_-]/g, '_');
  return WINDOWS_RESERVED_NAME_RE.test(safe) ? `_${safe}` : safe;
}

function emptyLedger() {
  return { version: 1, sessions: {} };
}

function defaultSession(cid) {
  return {
    conversationId: cid,
    parentId: '',
    childIds: [],
    chainDepth: 0,
    unattendedChainDepth: 0,
    handoffNumber: 0,
    title: '',
    floorTokens: null,
    handoffCompleted: false,
    lastHandoffAt: 0,
    lastArchivePath: '',
    cancelledUntil: 0,
    snoozeUntil: 0,
    countdownStartedAt: 0,
    countdownDurationSec: 0,
    userInteracted: false,
  };
}

/**
 * Create the 4-guard handoff state machine with persistent ledger and O_CREAT|O_EXCL atomic locks.
 */
export function createHandoffStateMachine({ dataDir, nowFn = Date.now }) {
  const ledgerPath = path.join(dataDir, 'ledger.json');
  const locksDir = path.join(dataDir, 'locks');

  const typingMap = new Map();
  const pausedRemainingMap = new Map();
  const simMap = new Map();

  function readLedger() {
    try {
      const raw = fs.readFileSync(ledgerPath, 'utf8').replace(/^\uFEFF/, '');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.sessions && typeof parsed.sessions === 'object') {
        return parsed;
      }
      return emptyLedger();
    } catch {
      return emptyLedger();
    }
  }

  function writeLedger(ledger) {
    atomicWriteFileSync(ledgerPath, JSON.stringify(ledger, null, 2) + '\n', { mode: 0o600 });
  }

  function getOrInitSession(ledger, cid) {
    if (!ledger.sessions[cid]) {
      ledger.sessions[cid] = defaultSession(cid);
    }
    return ledger.sessions[cid];
  }

  function getLockPath(cid) {
    return path.join(locksDir, `${sanitizeCid(cid)}.lock`);
  }

  function isLockActive(cid) {
    const lockPath = getLockPath(cid);
    try {
      const raw = fs.readFileSync(lockPath, 'utf8').replace(/^\uFEFF/, '');
      const data = JSON.parse(raw);
      const createdAt = Number(data?.createdAt || 0);
      if (createdAt > 0 && nowFn() - createdAt > STALE_LOCK_MS) {
        return false;
      }
      return true;
    } catch (err) {
      if (err?.code === 'ENOENT') return false;
      // If file exists but unreadable/non-JSON, inspect mtime
      try {
        const stat = fs.statSync(lockPath);
        return nowFn() - stat.mtimeMs <= STALE_LOCK_MS;
      } catch {
        return false;
      }
    }
  }

  function acquireExecutionLock(conversationId, { forceManual = false } = {}) {
    const cid = String(conversationId || '');
    const lockPath = getLockPath(cid);
    if (!cid) {
      return { ok: false, lockPath, reason: 'missing_conversation_id' };
    }

    const ledger = readLedger();
    const session = ledger.sessions[cid];
    if (!forceManual && session?.handoffCompleted) {
      return { ok: false, lockPath, reason: 'already_handed_off' };
    }

    fs.mkdirSync(locksDir, { recursive: true });

    const tryOpenExclusive = () => {
      const fd = fs.openSync(lockPath, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY, 0o600);
      try {
        const payload = JSON.stringify({
          pid: process.pid,
          conversationId: cid,
          createdAt: nowFn(),
        });
        fs.writeFileSync(fd, payload, 'utf8');
      } finally {
        fs.closeSync(fd);
      }
    };

    try {
      tryOpenExclusive();
      return { ok: true, lockPath };
    } catch (err) {
      if (err?.code !== 'EEXIST') {
        return { ok: false, lockPath, reason: err?.message || 'lock_error' };
      }

      // Check if existing lock is stale (> 120s)
      let stale = false;
      try {
        const content = JSON.parse(fs.readFileSync(lockPath, 'utf8').replace(/^\uFEFF/, ''));
        const createdAt = Number(content?.createdAt || 0);
        stale = createdAt > 0 && nowFn() - createdAt > STALE_LOCK_MS;
      } catch {
        try {
          const stat = fs.statSync(lockPath);
          stale = nowFn() - stat.mtimeMs > STALE_LOCK_MS;
        } catch {
          stale = false;
        }
      }

      if (stale) {
        try {
          fs.rmSync(lockPath, { force: true, maxRetries: 3, retryDelay: 25 });
          tryOpenExclusive();
          return { ok: true, lockPath };
        } catch (retryErr) {
          return { ok: false, lockPath, reason: retryErr?.code === 'EEXIST' ? 'lock_exists' : retryErr.message };
        }
      }

      return { ok: false, lockPath, reason: 'lock_exists' };
    }
  }

  function releaseExecutionLock(conversationId) {
    const lockPath = getLockPath(conversationId);
    try {
      fs.rmSync(lockPath, { force: true, maxRetries: 3, retryDelay: 25 });
    } catch {
      // Ignore
    }
  }

  function startSimulation(conversationId, countdownSec = 8) {
    const cid = String(conversationId || '');
    if (!cid) return;
    const sec = Math.max(1, Number(countdownSec) || 8);
    simMap.set(cid, { startedAt: nowFn(), durationSec: sec });
  }

  function cancelCountdown(conversationId) {
    const cid = String(conversationId || '');
    if (!cid) return;
    simMap.delete(cid);
    pausedRemainingMap.delete(cid);
    const ledger = readLedger();
    const session = getOrInitSession(ledger, cid);
    session.countdownStartedAt = 0;
    session.countdownDurationSec = 0;
    session.cancelledUntil = nowFn() + CANCEL_COOLDOWN_MS;
    writeLedger(ledger);
  }

  function snooze(conversationId, durationMs = 5 * 60 * 1000) {
    const cid = String(conversationId || '');
    if (!cid) return;
    simMap.delete(cid);
    pausedRemainingMap.delete(cid);
    const ledger = readLedger();
    const session = getOrInitSession(ledger, cid);
    session.countdownStartedAt = 0;
    session.countdownDurationSec = 0;
    session.snoozeUntil = nowFn() + Math.max(1000, Number(durationMs) || 5 * 60 * 1000);
    writeLedger(ledger);
  }

  function setUserTyping(conversationId, isTyping) {
    const cid = String(conversationId || '');
    if (!cid) return;
    const typing = Boolean(isTyping);
    const prev = typingMap.get(cid) || false;
    typingMap.set(cid, typing);

    if (typing === prev) return;

    const sim = simMap.get(cid);
    if (sim) {
      if (typing) {
        const elapsed = (nowFn() - sim.startedAt) / 1000;
        pausedRemainingMap.set(`sim:${cid}`, Math.max(1, sim.durationSec - elapsed));
      } else {
        const rem = pausedRemainingMap.get(`sim:${cid}`);
        if (Number.isFinite(rem)) {
          sim.startedAt = nowFn() - (sim.durationSec - rem) * 1000;
          pausedRemainingMap.delete(`sim:${cid}`);
        }
      }
      return;
    }

    const ledger = readLedger();
    const session = ledger.sessions[cid];
    if (session && session.countdownStartedAt > 0) {
      const dur = session.countdownDurationSec || 8;
      if (typing) {
        const elapsed = (nowFn() - session.countdownStartedAt) / 1000;
        pausedRemainingMap.set(cid, Math.max(1, dur - elapsed));
      } else {
        const rem = pausedRemainingMap.get(cid);
        if (Number.isFinite(rem)) {
          session.countdownStartedAt = nowFn() - (dur - rem) * 1000;
          pausedRemainingMap.delete(cid);
          writeLedger(ledger);
        }
      }
    }
  }

  function computeNextHandoffNumber(parentConversationId, rawTitle = '') {
    const parentCid = String(parentConversationId || '');
    const ledger = readLedger();
    const parentSession = parentCid ? ledger.sessions[parentCid] : null;
    const { titleNumber } = parseHandoffTitle(rawTitle);
    const parentNum = Number(parentSession?.handoffNumber || 0);
    const parentDepth = Number(parentSession?.chainDepth || 0);
    return Math.max(
      Number.isFinite(parentNum) && parentNum > 0 ? Math.floor(parentNum) : 0,
      Number.isFinite(parentDepth) && parentDepth > 0 ? Math.floor(parentDepth) : 0,
      titleNumber,
    ) + 1;
  }

  function recordHandoffSuccess({
    oldConversationId,
    newConversationId,
    manual = false,
    floorTokens = 0,
    archivePath = '',
    handoffNumber,
    title = '',
  }) {
    const oldCid = String(oldConversationId || '');
    const newCid = String(newConversationId || '');
    const ledger = readLedger();
    const now = nowFn();

    if (oldCid) {
      simMap.delete(oldCid);
      pausedRemainingMap.delete(oldCid);
      const oldSession = getOrInitSession(ledger, oldCid);
      oldSession.handoffCompleted = true;
      oldSession.lastHandoffAt = now;
      oldSession.lastArchivePath = String(archivePath || oldSession.lastArchivePath || '');
      oldSession.countdownStartedAt = 0;
      oldSession.countdownDurationSec = 0;
      if (manual) {
        oldSession.unattendedChainDepth = 0;
      }
      if (newCid && !oldSession.childIds.includes(newCid)) {
        oldSession.childIds.push(newCid);
      }
    }

    if (newCid) {
      const oldSession = oldCid ? ledger.sessions[oldCid] : null;
      const newSession = getOrInitSession(ledger, newCid);
      newSession.parentId = oldCid;
      newSession.chainDepth = (oldSession?.chainDepth || 0) + 1;
      newSession.unattendedChainDepth = manual ? 0 : (oldSession?.unattendedChainDepth || 0) + 1;
      const explicitNum = Number(handoffNumber);
      const fallbackNum =
        Math.max(Number(oldSession?.handoffNumber || 0), Number(oldSession?.chainDepth || 0)) + 1;
      newSession.handoffNumber =
        Number.isFinite(explicitNum) && explicitNum > 0 ? Math.floor(explicitNum) : fallbackNum;
      if (typeof title === 'string' && title.trim()) {
        newSession.title = title.trim();
      }
      newSession.floorTokens = floorTokens > 0 ? floorTokens : null;
      newSession.lastArchivePath = String(archivePath || '');
    }

    writeLedger(ledger);
  }

  function getLineage(conversationId) {
    const cid = String(conversationId || '');
    const ledger = readLedger();
    const current = ledger.sessions[cid];
    if (!current) {
      return {
        conversationId: cid,
        ancestors: [],
        children: [],
        chainDepth: 0,
        unattendedChainDepth: 0,
        handoffNumber: 0,
        title: '',
        lastArchivePath: '',
      };
    }

    const ancestors = [];
    const seen = new Set([cid]);
    let cursor = current.parentId;
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      ancestors.unshift(cursor);
      cursor = ledger.sessions[cursor]?.parentId || '';
    }

    const handoffNumber =
      Number(current.handoffNumber) > 0
        ? Math.floor(Number(current.handoffNumber))
        : Number(current.chainDepth) > 0
          ? Math.floor(Number(current.chainDepth))
          : 0;

    return {
      conversationId: cid,
      ancestors,
      children: [...(current.childIds || [])],
      chainDepth: current.chainDepth || 0,
      unattendedChainDepth: current.unattendedChainDepth || 0,
      handoffNumber,
      title: String(current.title || ''),
      lastArchivePath: current.lastArchivePath || '',
    };
  }

  function evaluate(snapshot, config) {
    const cid = String(snapshot?.conversationId || '');
    const now = nowFn();
    const ledger = readLedger();
    let ledgerDirty = false;
    const session = cid ? getOrInitSession(ledger, cid) : defaultSession('');

    // Track floorTokens & real user interaction for child handoff sessions
    if (cid && session.parentId) {
      if (
        session.floorTokens == null &&
        Number(snapshot?.usedTokens) > 0 &&
        !snapshot?.compactedRecently
      ) {
        session.floorTokens = Number(snapshot.usedTokens);
        ledgerDirty = true;
      }
      const hasRealUserInput =
        snapshot?.hasRealUserInput === true ||
        (Number.isFinite(Number(snapshot?.userInputCount)) && Number(snapshot.userInputCount) > 1);
      if (hasRealUserInput && !session.userInteracted) {
        session.userInteracted = true;
        session.unattendedChainDepth = 0;
        ledgerDirty = true;
      }
    }

    const maxTokens = Number(snapshot?.maxTokens) > 0 ? Number(snapshot.maxTokens) : 200000;
    const floorTokens = Number(session.floorTokens || 0);
    const baseThreshold = Number(config?.handoffPercent ?? 85);
    const warnPercent = Number(config?.warnPercent ?? 75);
    const maxChainDepth = Number(config?.maxChainDepth ?? 2);
    const countdownSec = Number(config?.countdownSec ?? 8);
    const effectiveThresholdPercent =
      session.parentId && floorTokens > 0
        ? Math.max(baseThreshold, Math.ceil(((floorTokens + MIN_HEADROOM_TOKENS) / maxTokens) * 100))
        : baseThreshold;

    const chainDepth = session.chainDepth || 0;
    const handoffNumber =
      Number(session.handoffNumber) > 0 ? Math.floor(Number(session.handoffNumber)) : chainDepth;
    const isTyping = cid ? typingMap.get(cid) === true : false;

    const makeResult = (overrides) => {
      if (ledgerDirty) writeLedger(ledger);
      return {
        phase: 'idle',
        reason: '',
        countdownLeftSec: 0,
        canTrigger: false,
        waitingForIdle: false,
        pausedByTyping: false,
        blockedReason: '',
        chainDepth,
        handoffNumber,
        floorTokens,
        effectiveThresholdPercent,
        simulationActive: false,
        ...overrides,
      };
    };

    // Simulation mode: allows previewing countdown without touching real threshold locks
    const sim = cid ? simMap.get(cid) : null;
    if (sim) {
      const elapsed = (now - sim.startedAt) / 1000;
      const left = Math.max(0, Math.ceil(sim.durationSec - elapsed));
      if (isTyping) {
        const rem = pausedRemainingMap.get(`sim:${cid}`);
        return makeResult({
          phase: 'typing_paused',
          reason: 'simulation_typing_paused',
          countdownLeftSec: Number.isFinite(rem) ? Math.ceil(rem) : left,
          pausedByTyping: true,
          simulationActive: true,
        });
      }
      if (left > 0) {
        return makeResult({
          phase: 'countdown',
          reason: 'simulation',
          countdownLeftSec: left,
          simulationActive: true,
        });
      }
      // Simulation finished: auto-clean without firing real handoff
      simMap.delete(cid);
      pausedRemainingMap.delete(`sim:${cid}`);
    }

    if (config?.enabled === false) {
      return makeResult({
        phase: 'disabled',
        reason: 'disabled_by_config',
        blockedReason: 'disabled',
      });
    }

    if (snapshot?.isSubagent === true) {
      return makeResult({
        phase: 'subagent_blocked',
        reason: snapshot.subagentReason || 'subagent',
        blockedReason: 'subagent',
      });
    }

    const lockedOrDone = session.handoffCompleted || (cid ? isLockActive(cid) : false);
    if (lockedOrDone) {
      return makeResult({
        phase: 'cooldown_or_locked',
        reason: session.handoffCompleted ? 'already_handed_off' : 'lock_active',
        blockedReason: session.handoffCompleted ? 'already_handed_off' : 'lock_active',
      });
    }

    if (snapshot?.compactedRecently) {
      if (session.countdownStartedAt > 0) {
        session.countdownStartedAt = 0;
        session.countdownDurationSec = 0;
        ledgerDirty = true;
      }
      return makeResult({
        phase: 'idle',
        reason: 'compacted_recently',
      });
    }

    const percent = Number(snapshot?.percent ?? 0);

    if (percent >= warnPercent && (now < session.snoozeUntil || now < session.cancelledUntil)) {
      return makeResult({
        phase: 'cooldown_or_locked',
        reason: now < session.snoozeUntil ? 'snoozed' : 'cancelled_cooldown',
        blockedReason: now < session.snoozeUntil ? 'snoozed' : 'cancelled',
      });
    }

    if (percent < warnPercent) {
      if (session.countdownStartedAt > 0) {
        session.countdownStartedAt = 0;
        session.countdownDurationSec = 0;
        ledgerDirty = true;
      }
      return makeResult({
        phase: 'idle',
        reason: 'below_warn_threshold',
      });
    }

    if (percent < baseThreshold) {
      if (session.countdownStartedAt > 0) {
        session.countdownStartedAt = 0;
        session.countdownDurationSec = 0;
        ledgerDirty = true;
      }
      return makeResult({
        phase: 'warn',
        reason: 'warn_threshold_reached',
      });
    }

    // Guard 4a: Child floor + 40k headroom guard
    if (session.parentId && floorTokens > 0 && percent < effectiveThresholdPercent) {
      return makeResult({
        phase: 'floor_guard',
        reason: `floor_${floorTokens}_requires_${effectiveThresholdPercent}%`,
        blockedReason: 'floor_guard',
      });
    }

    // Guard 4b: Consecutive unattended handoff chain circuit breaker
    if ((session.unattendedChainDepth || 0) >= maxChainDepth) {
      return makeResult({
        phase: 'chain_limit',
        reason: `unattended_chain_depth_${session.unattendedChainDepth}_reached_${maxChainDepth}`,
        blockedReason: 'chain_limit',
      });
    }

    if (config?.mode === 'notify') {
      return makeResult({
        phase: 'notify_only',
        reason: 'notify_mode',
      });
    }

    // Guard 3a: Wait while model/agent turn is actively running
    if (snapshot?.runState === 'RUN_STATE_RUNNING' || snapshot?.runState === 'RUN_STATE_CANCELLING') {
      return makeResult({
        phase: 'waiting_idle',
        reason: `waiting_for_${snapshot.runState}`,
        waitingForIdle: true,
      });
    }

    // Guard 3b: Pause countdown while user is typing
    if (isTyping) {
      const rem = pausedRemainingMap.get(cid);
      const left = Number.isFinite(rem)
        ? Math.ceil(rem)
        : session.countdownStartedAt > 0
          ? Math.max(1, Math.ceil((session.countdownDurationSec || countdownSec) - (now - session.countdownStartedAt) / 1000))
          : countdownSec;
      return makeResult({
        phase: 'typing_paused',
        reason: 'user_typing',
        countdownLeftSec: left,
        pausedByTyping: true,
      });
    }

    // Start or advance countdown
    if (!session.countdownStartedAt) {
      session.countdownStartedAt = now;
      session.countdownDurationSec = countdownSec;
      ledgerDirty = true;
    }

    const dur = session.countdownDurationSec || countdownSec;
    const elapsed = (now - session.countdownStartedAt) / 1000;
    const left = Math.max(0, Math.ceil(dur - elapsed));

    if (left > 0) {
      return makeResult({
        phase: 'countdown',
        reason: 'handoff_countdown_active',
        countdownLeftSec: left,
      });
    }

    return makeResult({
      phase: 'ready_to_handoff',
      reason: 'countdown_completed',
      countdownLeftSec: 0,
      canTrigger: true,
    });
  }

  return {
    evaluate,
    startSimulation,
    cancelCountdown,
    snooze,
    setUserTyping,
    acquireExecutionLock,
    releaseExecutionLock,
    computeNextHandoffNumber,
    recordHandoffSuccess,
    getLineage,
  };
}
