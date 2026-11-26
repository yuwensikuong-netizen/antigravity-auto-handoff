/**
 * Standalone Local Chinese Web Console Renderer for Antigravity Auto-Handoff.
 * Zero external CDN/network resources — 100% self-contained inline CSS, SVG & JS.
 */

const RELEASE_VERSION = 'v1.0.0';

const COMMUNITY_CREDITS = [
  'antigravity-codex-theme',
  'chuanban-antigravity-theme-patch',
  'Antigravity-Context-Window-Monitor',
  'antigravity-context-viewer',
  'antigravity-panel',
  'agy-powertools',
  'antigravity-context-monitor',
  'ctx-handoff-mod',
  'claude-auto-handoff',
  'handoff-compact',
  'aigent-os',
  'claude-handoff',
  'claude-marathon',
  'ContextCore',
  'catchup',
  'showagent',
];

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeJsonForHtml(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function formatTokensShort(n) {
  const num = Number(n) || 0;
  if (num >= 1000000) return `${(num / 1000000).toFixed(2)}M`;
  if (num >= 1000) return `${(num / 1000).toFixed(1)}K`;
  return String(Math.round(num));
}

function resolvePhaseMeta(decision, cfg) {
  if (!cfg || cfg.enabled === false) return { text: '已关闭', tone: 'muted' };
  if (!decision) return { text: '待命中', tone: 'good' };
  if (decision.simulationActive) return { text: `演练倒计时 ${decision.countdownLeftSec}s`, tone: 'danger' };
  switch (decision.phase) {
    case 'subagent_blocked': return { text: '子代理已隔离', tone: 'muted' };
    case 'cooldown_or_locked': return { text: '本轮已锁/冷却', tone: 'muted' };
    case 'floor_guard': return { text: '新窗净空保护', tone: 'good' };
    case 'chain_limit': return { text: '连续熔断暂停', tone: 'warn' };
    case 'waiting_idle': return { text: '待本轮收尾后续接', tone: 'warn' };
    case 'typing_paused': return { text: '输入暂停倒计时', tone: 'warn' };
    case 'countdown': return { text: `倒计时 ${decision.countdownLeftSec}s`, tone: 'danger' };
    case 'notify_only': return { text: '已达阈值(仅提醒)', tone: 'warn' };
    case 'ready_to_handoff': return { text: '正在交接...', tone: 'danger' };
    case 'warn': return { text: '预警水位', tone: 'warn' };
    default: return { text: '安全监控中', tone: 'good' };
  }
}

function formatCdpSyncSummary(lastSync) {
  if (!lastSync || typeof lastSync !== 'object') {
    return {
      ok: false,
      detail: '尚未完成首次聊天栏胶囊注入同步（守护进程启动后每 5 秒自动检测）',
      errors: [],
    };
  }
  const errors = Array.isArray(lastSync.errors) ? lastSync.errors : [];
  if (lastSync.ok) {
    const mounted = Number(lastSync.mountedCount ?? lastSync.targets ?? 0);
    const total = Number(lastSync.targets ?? mounted);
    const injected = Number(lastSync.injectedCount ?? 0);
    const portSuffix = lastSync.port ? ` · 端口 ${lastSync.port}` : '';
    const extra = injected > 0 ? `（本次新注入 ${injected}）` : '';
    return {
      ok: true,
      detail: `已挂载 ${mounted}/${total} 个 Antigravity 窗口胶囊${extra}${portSuffix}`,
      errors: [],
    };
  }
  const errLines = [];
  if (lastSync.error) errLines.push(String(lastSync.error));
  for (const item of errors) {
    if (!item) continue;
    const targetPrefix = item.targetUrl ? `[${item.targetUrl}] ` : '';
    errLines.push(`${targetPrefix}${item.error || '注入失败'}`);
  }
  let reasonText = '等待 CDP 调试通道就绪';
  if (lastSync.reason === 'no_devtools_active_port') {
    reasonText = '未检测到 DevToolsActivePort（未开启 CDP 调试参数，无法向聊天栏注入胶囊）';
  } else if (lastSync.reason === 'cdp_unreachable') {
    reasonText = `CDP 端口${lastSync.port ? ` ${lastSync.port}` : ''} 不可达`;
  } else if (Number(lastSync.targets || 0) === 0 && errors.length === 0) {
    reasonText = `已连上 CDP${lastSync.port ? ` (端口 ${lastSync.port})` : ''}，但未匹配到 Antigravity 聊天主窗口`;
  } else if (errors.length > 0) {
    reasonText = `共 ${lastSync.targets || errors.length} 个目标窗口，${errors.length} 个注入异常`;
  }
  const detail = errLines.length > 0 ? `${reasonText}：${errLines.join('；')}` : reasonText;
  return {
    ok: false,
    detail,
    errors: errLines,
  };
}

function renderDoctorItem(label, check) {
  const ok = Boolean(check && check.ok);
  const badgeClass = ok ? 'badge-ok' : 'badge-warn';
  const dotClass = ok ? 'status-dot is-ok' : 'status-dot is-warn';
  const badgeText = ok ? '正常' : '需注意';
  const detail = check && check.detail ? check.detail : ok ? '就绪' : '未就绪';
  return `<div class="doc-row">
    <div class="doc-left">
      <span class="${dotClass}" aria-hidden="true"></span>
      <div class="doc-main">
        <span class="doc-name">${escapeHtml(label)}</span>
        <span class="doc-detail">${escapeHtml(detail)}</span>
      </div>
    </div>
    <span class="badge ${badgeClass}">${badgeText}</span>
  </div>`;
}

export function renderStandalonePanelHtml({ port, token, initialStatus = {}, doctorReport = null } = {}) {
  const cfg = {
    enabled: true,
    mode: 'auto',
    warnPercent: 75,
    handoffPercent: 85,
    countdownSec: 8,
    switchBehavior: 'navigate',
    maxChainDepth: 2,
    copyToClipboard: true,
    desktopNotify: true,
    ...(initialStatus.config || {}),
  };
  const checks = (doctorReport && doctorReport.checks) || {};
  const cdpSyncData =
    (checks.cdp && checks.cdp.lastSync) ||
    (initialStatus && initialStatus.daemon && initialStatus.daemon.cdp) ||
    null;
  const cdpSyncCheck = formatCdpSyncSummary(cdpSyncData);
  const doctorEntries = [
    ['Node.js 运行时 (>= 22.13)', checks.node],
    ['LanguageServer RPC 连通性', checks.languageServer],
    ['agentapi 兜底工具', checks.agentapi],
    ['CDP 调试端口 (DevToolsActivePort)', checks.cdp],
    ['聊天栏胶囊注入状态', cdpSyncCheck],
    ['桌面启动器与 CDP/代理配置', checks.desktopEntry],
    ['守护进程与桥接服务', checks.daemon],
  ];
  const doctorOkCount = doctorEntries.filter(([, chk]) => Boolean(chk && chk.ok)).length;

  const snap = initialStatus.snapshot || null;
  const dec = initialStatus.decision || null;
  const lineage = initialStatus.lineage || {};
  const recentHandoffs = Array.isArray(lineage.history)
    ? lineage.history
    : Array.isArray(initialStatus.recentHandoffs)
    ? initialStatus.recentHandoffs
    : [];

  const hasSnap = Boolean(snap && (snap.exists || typeof snap.percent === 'number'));
  const pct = hasSnap && typeof snap.percent === 'number' ? Math.round(snap.percent) : 0;
  const cachePct = hasSnap && typeof snap.stepCacheHitPercent === 'number' ? Math.round(snap.stepCacheHitPercent) : 0;
  const sessionCachePct = hasSnap && typeof snap.sessionCacheHitPercent === 'number' ? Math.round(snap.sessionCacheHitPercent || 0) : 0;
  const modelName = String((snap && (snap.modelDisplayName || snap.model)) || '').trim();
  const chainDepth = dec && typeof dec.chainDepth === 'number' ? dec.chainDepth : Number(lineage.chainDepth || 0);
  const handoffNum = Number(lineage.handoffNumber || 0) > 0 ? Math.floor(Number(lineage.handoffNumber)) : 0;
  const sessionRelayText =
    handoffNum > 0
      ? `续接 #${handoffNum} · 第 ${chainDepth} 代`
      : chainDepth > 0
        ? `续接 #${chainDepth} · 第 ${chainDepth} 代`
        : '原会话 · 0 次续接';
  const phase = resolvePhaseMeta(dec, cfg);
  const warnPos = Math.min(98, Math.max(2, Number(cfg.warnPercent || 75)));
  const handoffPos = Math.min(98, Math.max(2, Number(cfg.handoffPercent || 85)));

  const bootstrapData = {
    port: Number(port || 0),
    token: String(token || ''),
    initialStatus,
    doctorReport,
  };

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Antigravity 自动续接助手 · 本地控制台</title>
<style>
  :root {
    --bg: #f4f6fb;
    --bg-wash-1: rgba(37, 99, 235, 0.11);
    --bg-wash-2: rgba(5, 150, 105, 0.08);
    --card: rgba(255, 255, 255, 0.9);
    --card-solid: #ffffff;
    --surface: #f8fafc;
    --border: rgba(15, 23, 42, 0.09);
    --border-strong: rgba(15, 23, 42, 0.16);
    --ink: #0f172a;
    --muted: #5b6476;
    --accent: #2563eb;
    --accent-2: #4f46e5;
    --accent-soft: rgba(37, 99, 235, 0.1);
    --accent-ring: rgba(37, 99, 235, 0.22);
    --ok: #059669;
    --ok-soft: rgba(5, 150, 105, 0.11);
    --warn: #d97706;
    --warn-soft: rgba(217, 119, 6, 0.12);
    --danger: #dc2626;
    --danger-soft: rgba(220, 38, 38, 0.12);
    --track: rgba(15, 23, 42, 0.09);
    --switch-off: rgba(15, 23, 42, 0.16);
    --shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.04), 0 6px 20px rgba(15, 23, 42, 0.04);
    --shadow-md: 0 12px 32px rgba(15, 23, 42, 0.08), 0 2px 8px rgba(15, 23, 42, 0.04);
    --mono: "JetBrains Mono", "SFMono-Regular", ui-monospace, Menlo, Consolas, monospace;
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      --bg: #0a0d14;
      --bg-wash-1: rgba(59, 130, 246, 0.16);
      --bg-wash-2: rgba(16, 185, 129, 0.11);
      --card: rgba(19, 24, 35, 0.86);
      --card-solid: #131823;
      --surface: rgba(255, 255, 255, 0.035);
      --border: rgba(255, 255, 255, 0.09);
      --border-strong: rgba(255, 255, 255, 0.17);
      --ink: #f1f5f9;
      --muted: #94a3b8;
      --accent: #3b82f6;
      --accent-2: #6366f1;
      --accent-soft: rgba(59, 130, 246, 0.16);
      --accent-ring: rgba(59, 130, 246, 0.28);
      --ok: #34d399;
      --ok-soft: rgba(52, 211, 153, 0.13);
      --warn: #fbbf24;
      --warn-soft: rgba(251, 191, 36, 0.14);
      --danger: #f87171;
      --danger-soft: rgba(248, 113, 113, 0.15);
      --track: rgba(255, 255, 255, 0.1);
      --switch-off: rgba(255, 255, 255, 0.18);
      --shadow-sm: 0 2px 10px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.05);
      --shadow-md: 0 16px 40px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.06);
    }
  }
  :root[data-theme="dark"] {
    --bg: #0a0d14;
    --bg-wash-1: rgba(59, 130, 246, 0.16);
    --bg-wash-2: rgba(16, 185, 129, 0.11);
    --card: rgba(19, 24, 35, 0.86);
    --card-solid: #131823;
    --surface: rgba(255, 255, 255, 0.035);
    --border: rgba(255, 255, 255, 0.09);
    --border-strong: rgba(255, 255, 255, 0.17);
    --ink: #f1f5f9;
    --muted: #94a3b8;
    --accent: #3b82f6;
    --accent-2: #6366f1;
    --accent-soft: rgba(59, 130, 246, 0.16);
    --accent-ring: rgba(59, 130, 246, 0.28);
    --ok: #34d399;
    --ok-soft: rgba(52, 211, 153, 0.13);
    --warn: #fbbf24;
    --warn-soft: rgba(251, 191, 36, 0.14);
    --danger: #f87171;
    --danger-soft: rgba(248, 113, 113, 0.15);
    --track: rgba(255, 255, 255, 0.1);
    --switch-off: rgba(255, 255, 255, 0.18);
    --shadow-sm: 0 2px 10px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.05);
    --shadow-md: 0 16px 40px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.06);
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    padding: 26px 18px 56px;
    background-color: var(--bg);
    background-image:
      radial-gradient(ellipse 80% 42% at 20% -8%, var(--bg-wash-1), transparent 65%),
      radial-gradient(ellipse 60% 36% at 85% -10%, var(--bg-wash-2), transparent 60%);
    background-repeat: no-repeat;
    color: var(--ink);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", sans-serif;
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
  }
  .container { max-width: 1040px; margin: 0 auto; display: flex; flex-direction: column; gap: 18px; }

  /* Elevated Glass Header */
  .header {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 14px;
    padding: 16px 20px;
    border-radius: 16px;
    background: var(--card);
    border: 1px solid var(--border);
    box-shadow: var(--shadow-md);
    backdrop-filter: blur(18px) saturate(1.2);
  }
  .header-brand { display: flex; align-items: center; gap: 13px; min-width: 0; }
  .brand-emblem {
    width: 42px;
    height: 42px;
    border-radius: 12px;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: linear-gradient(135deg, rgba(37, 99, 235, 0.16), rgba(5, 150, 105, 0.16));
    border: 1px solid var(--border-strong);
    color: var(--accent);
  }
  .header-title-row { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; }
  .header h1 { margin: 0; font-size: 19px; font-weight: 700; letter-spacing: -0.02em; }
  .ver-pill {
    padding: 2px 8px;
    border-radius: 9999px;
    font-size: 11px;
    font-weight: 600;
    font-family: var(--mono);
    background: var(--surface);
    border: 1px solid var(--border);
    color: var(--muted);
  }
  .header .sub { color: var(--muted); font-size: 12.5px; margin-top: 2px; }
  .header-right { display: inline-flex; align-items: center; gap: 10px; flex-wrap: wrap; }

  /* Cards & Grid */
  .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; align-items: start; }
  @media (max-width: 820px) { .grid { grid-template-columns: 1fr; } }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 20px 22px;
    box-shadow: var(--shadow-sm);
    backdrop-filter: blur(14px);
  }
  .card-hdr {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 16px;
  }
  .card h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 650;
    letter-spacing: -0.015em;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .card-sub-meta { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }

  /* Badges & Pulsing Status */
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 10px;
    border-radius: 9999px;
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
  }
  .badge-ok { background: var(--ok-soft); color: var(--ok); }
  .badge-warn { background: var(--warn-soft); color: var(--warn); }
  .badge-danger { background: var(--danger-soft); color: var(--danger); }
  .badge-muted { background: var(--surface); border: 1px solid var(--border); color: var(--muted); }
  .pulse-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: currentColor;
    box-shadow: 0 0 0 0 currentColor;
    animation: pulse-ring 2s ease-out infinite;
  }
  @keyframes pulse-ring {
    0% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.55); }
    70% { box-shadow: 0 0 0 7px rgba(16, 185, 129, 0); }
    100% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0); }
  }

  /* Telemetry KPI Overview */
  .kpi-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 16px; }
  @media (max-width: 820px) { .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 480px) { .kpi-grid { grid-template-columns: 1fr; } }
  .kpi-tile {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 13px 14px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }
  .kpi-label { font-size: 11.5px; font-weight: 500; color: var(--muted); }
  .kpi-val {
    font-size: 22px;
    font-weight: 700;
    letter-spacing: -0.025em;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .kpi-val.is-model { font-size: 14px; font-family: var(--mono); font-weight: 600; line-height: 1.75; }
  .kpi-sub { font-size: 11.5px; color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

  .progress-wrap { margin-bottom: 16px; }
  .bar-track {
    position: relative;
    width: 100%;
    height: 10px;
    border-radius: 9999px;
    background: var(--track);
    overflow: hidden;
  }
  .bar-fill {
    height: 100%;
    border-radius: 9999px;
    background: linear-gradient(90deg, #059669, #34d399);
    transition: width 280ms cubic-bezier(0.2, 0.8, 0.2, 1), background 200ms ease;
  }
  .bar-fill[data-tone="warn"] { background: linear-gradient(90deg, #d97706, #fbbf24); }
  .bar-fill[data-tone="danger"] { background: linear-gradient(90deg, #dc2626, #f87171); }
  .bar-tick { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--ink); opacity: 0.3; pointer-events: none; }
  .bar-meta {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    margin-top: 6px;
    font-size: 11.5px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }

  /* Quick Session Action Deck */
  .action-deck {
    padding-top: 14px;
    border-top: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .action-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
  .action-cid-wrap { flex: 1 1 280px; display: flex; flex-direction: column; gap: 4px; }
  .action-cid-wrap label { font-size: 12px; font-weight: 550; color: var(--muted); }
  .action-btns { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; padding-top: 18px; }
  @media (max-width: 700px) { .action-btns { padding-top: 0; } }

  /* Form Controls */
  .field { margin-bottom: 14px; }
  .field label {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    font-weight: 550;
    margin-bottom: 6px;
  }
  .val-pill {
    padding: 2px 9px;
    border-radius: 9999px;
    font-size: 11.5px;
    font-weight: 600;
    font-family: var(--mono);
    font-variant-numeric: tabular-nums;
    background: var(--accent-soft);
    color: var(--accent);
  }
  .field select,
  .field input[type="text"],
  .field input[type="number"],
  .action-cid-wrap input[type="text"] {
    width: 100%;
    padding: 8px 11px;
    border-radius: 9px;
    border: 1px solid var(--border-strong);
    background: var(--card-solid);
    color: var(--ink);
    font-size: 13px;
    font-family: inherit;
    outline: none;
    transition: border-color 140ms ease, box-shadow 140ms ease;
  }
  .action-cid-wrap input[type="text"] { font-family: var(--mono); font-size: 12.5px; }
  .field select:focus,
  .field input[type="text"]:focus,
  .field input[type="number"]:focus,
  .action-cid-wrap input[type="text"]:focus {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-ring);
  }
  input[type="range"] {
    -webkit-appearance: none;
    appearance: none;
    width: 100%;
    height: 6px;
    border-radius: 9999px;
    background: var(--track);
    outline: none;
    cursor: pointer;
    margin: 4px 0 2px;
  }
  input[type="range"]::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: linear-gradient(135deg, var(--accent), var(--accent-2));
    border: 2px solid var(--card-solid);
    box-shadow: 0 1px 4px rgba(37, 99, 235, 0.45);
    transition: transform 140ms ease, box-shadow 140ms ease;
  }
  input[type="range"]::-webkit-slider-thumb:hover {
    transform: scale(1.12);
    box-shadow: 0 0 0 4px var(--accent-ring);
  }
  input[type="range"]::-moz-range-thumb {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: linear-gradient(135deg, var(--accent), var(--accent-2));
    border: 2px solid var(--card-solid);
  }

  /* Animated Pill Toggle Switch */
  .row-check {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 0;
    border-bottom: 1px solid var(--border);
    font-size: 13px;
  }
  .row-check-first { padding-top: 2px; margin-bottom: 12px; }
  .row-check-info { display: flex; flex-direction: column; gap: 2px; }
  .row-check-title { font-weight: 550; }
  .row-check-desc { font-size: 11.5px; color: var(--muted); }
  .switch { position: relative; display: inline-flex; align-items: center; cursor: pointer; flex-shrink: 0; }
  .switch input { position: absolute; opacity: 0; width: 0; height: 0; margin: 0; pointer-events: none; }
  .switch-track {
    width: 38px;
    height: 22px;
    border-radius: 9999px;
    background: var(--switch-off);
    border: 1px solid var(--border);
    padding: 2px;
    display: inline-flex;
    align-items: center;
    transition: background 180ms cubic-bezier(0.2, 0.8, 0.2, 1), border-color 180ms ease;
  }
  .switch-thumb {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: #ffffff;
    box-shadow: 0 1px 3px rgba(15, 23, 42, 0.3);
    transition: transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .switch input:checked + .switch-track {
    background: linear-gradient(135deg, var(--accent), var(--accent-2));
    border-color: transparent;
  }
  .switch input:checked + .switch-track .switch-thumb { transform: translateX(16px); }
  .switch input:focus-visible + .switch-track { box-shadow: 0 0 0 3px var(--accent-ring); }

  /* Buttons */
  .btn-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    border: 1px solid var(--border-strong);
    background: var(--card-solid);
    color: var(--ink);
    border-radius: 9px;
    padding: 8px 14px;
    font-size: 12.5px;
    font-weight: 550;
    cursor: pointer;
    font-family: inherit;
    transition: background 140ms ease, border-color 140ms ease, transform 140ms ease, box-shadow 140ms ease;
  }
  .btn:hover { background: var(--surface); transform: translateY(-0.5px); }
  .btn:active { transform: translateY(0); }
  .btn-sm { padding: 5px 11px; font-size: 12px; border-radius: 8px; }
  .btn-primary {
    background: linear-gradient(135deg, var(--accent), var(--accent-2));
    border-color: transparent;
    color: #ffffff;
    font-weight: 600;
    box-shadow: 0 2px 10px rgba(37, 99, 235, 0.28);
  }
  .btn-primary:hover { filter: brightness(1.06); background: linear-gradient(135deg, var(--accent), var(--accent-2)); box-shadow: 0 4px 14px rgba(37, 99, 235, 0.36); }
  .toast { margin-top: 8px; font-size: 12.5px; font-weight: 500; color: var(--ok); min-height: 18px; }

  /* Doctor Rows */
  .doc-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 11px 0;
    border-bottom: 1px solid var(--border);
    font-size: 13px;
  }
  .doc-row:last-child { border-bottom: none; padding-bottom: 0; }
  .doc-left { display: flex; align-items: flex-start; gap: 10px; min-width: 0; flex: 1; }
  .status-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    margin-top: 6px;
    flex-shrink: 0;
  }
  .status-dot.is-ok { background: var(--ok); box-shadow: 0 0 0 3px var(--ok-soft); }
  .status-dot.is-warn { background: var(--warn); box-shadow: 0 0 0 3px var(--warn-soft); }
  .doc-main { display: flex; flex-direction: column; min-width: 0; gap: 2px; }
  .doc-name { font-weight: 600; color: var(--ink); }
  .doc-detail { color: var(--muted); font-size: 12px; word-break: break-word; }

  /* History Relay Chain */
  .history-list { display: flex; flex-direction: column; gap: 10px; font-size: 12.5px; color: var(--muted); }
  .history-item {
    padding: 12px 14px;
    border-radius: 11px;
    background: var(--surface);
    border: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .history-top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .num-chip {
    display: inline-flex;
    align-items: center;
    padding: 2px 9px;
    border-radius: 9999px;
    font-family: var(--mono);
    font-size: 11.5px;
    font-weight: 700;
    background: var(--ok-soft);
    color: var(--ok);
  }
  .id-chip {
    display: inline-flex;
    align-items: center;
    padding: 2px 9px;
    border-radius: 7px;
    font-family: var(--mono);
    font-size: 12px;
    font-weight: 600;
    background: var(--card-solid);
    border: 1px solid var(--border);
    color: var(--ink);
  }
  .depth-chip {
    padding: 2px 8px;
    border-radius: 9999px;
    font-size: 11px;
    font-weight: 600;
    background: var(--accent-soft);
    color: var(--accent);
  }
  .history-title { font-size: 12.5px; font-weight: 600; color: var(--ink); word-break: break-word; }
  .history-path { font-family: var(--mono); font-size: 11.5px; color: var(--muted); word-break: break-all; }
  .history-empty {
    padding: 18px 16px;
    border-radius: 11px;
    background: var(--surface);
    border: 1px dashed var(--border-strong);
    color: var(--muted);
    font-size: 12.5px;
    text-align: center;
  }

  /* Footer Credits & Disclaimer */
  .footer-card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 20px 22px;
    box-shadow: var(--shadow-sm);
    display: grid;
    grid-template-columns: 1.3fr 1fr;
    gap: 20px;
  }
  @media (max-width: 820px) { .footer-card { grid-template-columns: 1fr; } }
  .footer-title { margin: 0 0 8px; font-size: 13.5px; font-weight: 650; color: var(--ink); }
  .footer-text { margin: 0 0 10px; font-size: 12px; color: var(--muted); line-height: 1.6; }
  .credit-chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .credit-chip {
    padding: 2px 8px;
    border-radius: 6px;
    font-family: var(--mono);
    font-size: 11px;
    background: var(--surface);
    border: 1px solid var(--border);
    color: var(--muted);
  }
  .credit-chip.is-primary {
    background: var(--accent-soft);
    border-color: transparent;
    color: var(--accent);
    font-family: inherit;
    font-weight: 600;
  }
  .disclaimer-panel {
    padding: 12px 14px;
    border-radius: 11px;
    background: var(--surface);
    border: 1px solid var(--border);
    font-size: 12px;
    color: var(--muted);
    line-height: 1.65;
  }
</style>
</head>
<body>
  <div class="container">
    <header class="header">
      <div class="header-brand">
        <div class="brand-emblem" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
            <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
            <path d="M16 16h5v5" />
          </svg>
        </div>
        <div>
          <div class="header-title-row">
            <h1>Antigravity 自动续接助手 · 本地控制台</h1>
            <span class="ver-pill">${RELEASE_VERSION}</span>
          </div>
          <div class="sub">守护进程端口：<span style="font-family:var(--mono)">${escapeHtml(String(port || '--'))}</span> · 零注入损耗遥测 · 100% 本地回环运行</div>
        </div>
      </div>
      <div class="header-right">
        <button type="button" class="btn btn-sm" id="btn-theme" title="切换浅色/深色外观">切换主题</button>
        <span id="daemon-pill" class="badge badge-ok"><span class="pulse-dot" aria-hidden="true"></span>守护进程在线</span>
      </div>
    </header>

    <section class="card" aria-label="实时会话遥测概览与快捷操作">
      <div class="card-hdr">
        <h2>实时会话遥测概览</h2>
        <div class="card-sub-meta">
          <span id="live-phase-pill" class="badge badge-${phase.tone === 'danger' ? 'danger' : phase.tone === 'warn' ? 'warn' : phase.tone === 'muted' ? 'muted' : 'ok'}">${escapeHtml(phase.text)}</span>
          <button type="button" class="btn btn-sm" id="btn-refresh-status">刷新状态</button>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-tile">
          <span class="kpi-label">上下文占用</span>
          <span id="kpi-ctx-pct" class="kpi-val">${hasSnap ? `${pct}%` : '--'}</span>
          <span id="kpi-ctx-sub" class="kpi-sub">${hasSnap ? `${escapeHtml(formatTokensShort(snap.usedTokens))} / ${escapeHtml(formatTokensShort(snap.maxTokens))} tokens` : '等待活跃会话采样'}</span>
        </div>
        <div class="kpi-tile">
          <span class="kpi-label">Prefix 缓存命中</span>
          <span id="kpi-cache-pct" class="kpi-val">${hasSnap ? `${cachePct}%` : '--'}</span>
          <span id="kpi-cache-sub" class="kpi-sub">${hasSnap ? `本轮命中 · 累计 ${sessionCachePct}%` : '等待首轮生成步'}</span>
        </div>
        <div class="kpi-tile">
          <span class="kpi-label">当前检测模型</span>
          <span id="kpi-model" class="kpi-val is-model" title="${escapeHtml(modelName || '自动检测')}">${escapeHtml(modelName || '自动跟随')}</span>
          <span id="kpi-chain" class="kpi-sub">${escapeHtml(sessionRelayText)}</span>
        </div>
        <div class="kpi-tile">
          <span class="kpi-label">当前续接策略</span>
          <span id="kpi-policy" class="kpi-val">${escapeHtml(String(warnPos))}% / ${escapeHtml(String(handoffPos))}%</span>
          <span id="kpi-policy-sub" class="kpi-sub">${cfg.mode === 'notify' ? '仅提醒模式' : '自动开新窗'} · ${cfg.switchBehavior === 'background' ? '后台静默' : '自动跳转'}</span>
        </div>
      </div>

      <div class="progress-wrap">
        <div class="bar-track">
          <div id="live-bar-fill" class="bar-fill" data-tone="${phase.tone === 'danger' ? 'danger' : phase.tone === 'warn' ? 'warn' : 'good'}" style="width:${hasSnap ? Math.min(100, Math.max(0, pct)) : 0}%"></div>
          <div id="live-warn-tick" class="bar-tick" style="left:${warnPos}%"></div>
          <div id="live-handoff-tick" class="bar-tick" style="left:${handoffPos}%"></div>
        </div>
        <div class="bar-meta">
          <span id="live-sync-hint">自动遥测轮询已启用（每 3 秒同步一次）</span>
          <span id="live-threshold-text">预警线 ${escapeHtml(String(warnPos))}% · 自动交接线 ${escapeHtml(String(handoffPos))}%</span>
        </div>
      </div>

      <div class="action-deck">
        <div class="action-bar">
          <div class="action-cid-wrap">
            <label for="act-cid">目标会话 ID（留空自动取当前活跃会话）</label>
            <input type="text" id="act-cid" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" value="${escapeHtml(String((snap && snap.conversationId) || ''))}" />
          </div>
          <div class="action-btns">
            <button type="button" class="btn" id="btn-sim">模拟 8 秒倒计时演练</button>
            <button type="button" class="btn" id="btn-copy">仅生成并复制交接单</button>
            <button type="button" class="btn btn-primary" id="btn-trigger">立即开新窗续跑</button>
          </div>
        </div>
        <div id="act-toast" class="toast"></div>
      </div>
    </section>

    <div class="grid">
      <section class="card">
        <div class="card-hdr">
          <h2>自动续接参数设置</h2>
          <span class="ver-pill">即时同步至全部窗口</span>
        </div>

        <div class="row-check row-check-first">
          <div class="row-check-info">
            <span class="row-check-title">启用自动续接监控</span>
            <span class="row-check-desc">后台实时跟踪上下文水位并在阈值触发保护</span>
          </div>
          <label class="switch">
            <input type="checkbox" id="cfg-enabled" ${cfg.enabled !== false ? 'checked' : ''} />
            <span class="switch-track"><span class="switch-thumb"></span></span>
          </label>
        </div>

        <div class="field">
          <label for="cfg-mode"><span>触发模式</span></label>
          <select id="cfg-mode">
            <option value="auto" ${cfg.mode === 'auto' ? 'selected' : ''}>自动开新窗（倒计时后自动续跑）</option>
            <option value="notify" ${cfg.mode === 'notify' ? 'selected' : ''}>仅提醒（到阈值弹横幅由我手动点）</option>
          </select>
        </div>

        <div class="field">
          <label for="cfg-warn"><span>预警阈值</span><span id="lbl-warn" class="val-pill">${escapeHtml(String(cfg.warnPercent))}%</span></label>
          <input type="range" id="cfg-warn" min="5" max="95" value="${escapeHtml(String(cfg.warnPercent))}" />
        </div>

        <div class="field">
          <label for="cfg-handoff"><span>自动交接阈值</span><span id="lbl-handoff" class="val-pill">${escapeHtml(String(cfg.handoffPercent))}%</span></label>
          <input type="range" id="cfg-handoff" min="10" max="98" value="${escapeHtml(String(cfg.handoffPercent))}" />
        </div>

        <div class="field">
          <label for="cfg-countdown"><span>倒计时秒数 (3~60s)</span><span id="lbl-countdown" class="val-pill">${escapeHtml(String(cfg.countdownSec))}s</span></label>
          <input type="range" id="cfg-countdown" min="3" max="60" value="${escapeHtml(String(cfg.countdownSec))}" />
        </div>

        <div class="field">
          <label for="cfg-switch"><span>开新窗后跳转行为</span></label>
          <select id="cfg-switch">
            <option value="navigate" ${cfg.switchBehavior === 'navigate' ? 'selected' : ''}>自动跳转到新窗口（推荐）</option>
            <option value="background" ${cfg.switchBehavior === 'background' ? 'selected' : ''}>后台静默创建，不打断当前浏览</option>
          </select>
        </div>

        <div class="field">
          <label for="cfg-chain"><span>连续无人接管熔断上限 (次)</span></label>
          <input type="number" id="cfg-chain" min="1" max="10" value="${escapeHtml(String(cfg.maxChainDepth ?? 2))}" />
        </div>

        <div class="row-check">
          <div class="row-check-info">
            <span class="row-check-title">同时复制到剪贴板兜底</span>
            <span class="row-check-desc">开新窗时同步将脱敏后的交接单写入剪贴板</span>
          </div>
          <label class="switch">
            <input type="checkbox" id="cfg-clip" ${cfg.copyToClipboard !== false ? 'checked' : ''} />
            <span class="switch-track"><span class="switch-thumb"></span></span>
          </label>
        </div>

        <div class="row-check" style="border-bottom:none;">
          <div class="row-check-info">
            <span class="row-check-title">发送系统桌面通知</span>
            <span class="row-check-desc">跨平台本地系统通知，提醒交接完成与异常状态</span>
          </div>
          <label class="switch">
            <input type="checkbox" id="cfg-notify" ${cfg.desktopNotify !== false ? 'checked' : ''} />
            <span class="switch-track"><span class="switch-thumb"></span></span>
          </label>
        </div>

        <div class="btn-row">
          <button type="button" class="btn btn-primary" id="btn-save">保存配置</button>
        </div>
        <div id="cfg-toast" class="toast"></div>
      </section>

      <section class="card">
        <div class="card-hdr">
          <h2>绿灯环境体检表</h2>
          <div class="card-sub-meta">
            <span id="doctor-summary-pill" class="badge ${doctorOkCount === doctorEntries.length ? 'badge-ok' : 'badge-warn'}">${doctorOkCount}/${doctorEntries.length} 项正常</span>
            <button type="button" class="btn btn-sm" id="btn-doctor">重新体检</button>
          </div>
        </div>
        <div id="doctor-list">
          ${doctorEntries.map(([label, chk]) => renderDoctorItem(label, chk)).join('')}
        </div>
      </section>
    </div>

    <section class="card">
      <div class="card-hdr">
        <h2>历史交接记录与接力链</h2>
        <span id="history-count-pill" class="ver-pill">${recentHandoffs.length} 条记录</span>
      </div>
      <div id="history-box" class="history-list">
        ${recentHandoffs.length === 0
          ? '<div class="history-empty">暂无历史交接记录。当触发自动或手动续接后，新旧会话映射与交接归档路径会实时显示在此处。</div>'
          : recentHandoffs
              .map((h) => {
                const seqNum = Number(h.handoffNumber || h.chainDepth || 0);
                const numBadge = seqNum > 0 ? `<span class="num-chip">续接 #${escapeHtml(String(Math.floor(seqNum)))}</span>` : '';
                const depthBadge = h.chainDepth ? `<span class="depth-chip">第 ${escapeHtml(String(h.chainDepth))} 代</span>` : '';
                const titleLine = h.title && String(h.title).trim() ? `<div class="history-title">${escapeHtml(String(h.title).trim())}</div>` : '';
                return `<div class="history-item"><div class="history-top">${numBadge}<span class="id-chip">${escapeHtml(String(h.oldConversationId || '').slice(0, 8) || '--------')} → ${escapeHtml(String(h.newConversationId || '').slice(0, 8) || '--------')}</span>${depthBadge}</div>${titleLine}<div class="history-path">${escapeHtml(h.archivePath || '')}</div></div>`;
              })
              .join('')}
      </div>
    </section>

    <footer class="footer-card">
      <div>
        <h3 class="footer-title">开源致谢与社区灵感</h3>
        <p class="footer-text">特别感谢 <strong>Google Gemini &amp; Antigravity</strong> 提供的 AI 协同工程与原生运行时生态，并向以下启发本工具设计与安全实践的开源插件原作者及贡献者致敬：</p>
        <div class="credit-chips">
          <span class="credit-chip is-primary">Google Gemini &amp; Antigravity</span>
          ${COMMUNITY_CREDITS.map((name) => `<span class="credit-chip">${escapeHtml(name)}</span>`).join('')}
        </div>
      </div>
      <div>
        <h3 class="footer-title">免责协议与隐私声明</h3>
        <div class="disclaimer-panel">
          本软件为独立社区开源项目，与 Google LLC 或 Antigravity 官方团队无任何隶属、授权或背书关系。全部源码基于 <strong>MIT License</strong> 按“现状（AS-IS）”提供，不作任何明示或暗示担保。全部监控、交接简报与桥接服务均 <strong>100% 本地回环（127.0.0.1）</strong> 运行，零外部遥测，使用风险由用户自行评估承担。
        </div>
      </div>
    </footer>
  </div>
  <script>
  (() => {
    const BOOT = ${safeJsonForHtml(bootstrapData)};
    const headers = { 'Content-Type': 'application/json', 'X-Handoff-Token': BOOT.token };

    const rootEl = document.documentElement;
    const themeBtn = document.getElementById('btn-theme');
    try {
      const savedTheme = localStorage.getItem('ag-handoff-console-theme');
      if (savedTheme === 'dark' || savedTheme === 'light') {
        rootEl.setAttribute('data-theme', savedTheme);
      }
    } catch (_) {}
    if (themeBtn) {
      themeBtn.addEventListener('click', () => {
        const cur = rootEl.getAttribute('data-theme');
        const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        const isDark = cur === 'dark' || (!cur && prefersDark);
        const next = isDark ? 'light' : 'dark';
        rootEl.setAttribute('data-theme', next);
        try { localStorage.setItem('ag-handoff-console-theme', next); } catch (_) {}
      });
    }

    const warnEl = document.getElementById('cfg-warn');
    const handoffEl = document.getElementById('cfg-handoff');
    const countdownEl = document.getElementById('cfg-countdown');
    warnEl.addEventListener('input', () => { document.getElementById('lbl-warn').textContent = warnEl.value + '%'; });
    handoffEl.addEventListener('input', () => { document.getElementById('lbl-handoff').textContent = handoffEl.value + '%'; });
    countdownEl.addEventListener('input', () => { document.getElementById('lbl-countdown').textContent = countdownEl.value + 's'; });

    function setMsg(id, msg, isErr) {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = msg || '';
      el.style.color = isErr ? 'var(--danger)' : 'var(--ok)';
    }

    function formatTokensShort(n) {
      const num = Number(n) || 0;
      if (num >= 1000000) return (num / 1000000).toFixed(2) + 'M';
      if (num >= 1000) return (num / 1000).toFixed(1) + 'K';
      return String(Math.round(num));
    }

    function phaseMeta(dec, cfg) {
      if (!cfg || cfg.enabled === false) return { text: '已关闭', tone: 'muted' };
      if (!dec) return { text: '待命中', tone: 'good' };
      if (dec.simulationActive) return { text: '演练倒计时 ' + dec.countdownLeftSec + 's', tone: 'danger' };
      switch (dec.phase) {
        case 'subagent_blocked': return { text: '子代理已隔离', tone: 'muted' };
        case 'cooldown_or_locked': return { text: '本轮已锁/冷却', tone: 'muted' };
        case 'floor_guard': return { text: '新窗净空保护', tone: 'good' };
        case 'chain_limit': return { text: '连续熔断暂停', tone: 'warn' };
        case 'waiting_idle': return { text: '待本轮收尾后续接', tone: 'warn' };
        case 'typing_paused': return { text: '输入暂停倒计时', tone: 'warn' };
        case 'countdown': return { text: '倒计时 ' + dec.countdownLeftSec + 's', tone: 'danger' };
        case 'notify_only': return { text: '已达阈值(仅提醒)', tone: 'warn' };
        case 'ready_to_handoff': return { text: '正在交接...', tone: 'danger' };
        case 'warn': return { text: '预警水位', tone: 'warn' };
        default: return { text: '安全监控中', tone: 'good' };
      }
    }

    function renderHistoryBox(items) {
      const box = document.getElementById('history-box');
      const countPill = document.getElementById('history-count-pill');
      if (!box) return;
      const list = Array.isArray(items) ? items : [];
      if (countPill) countPill.textContent = list.length + ' 条记录';
      if (list.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'history-empty';
        empty.textContent = '暂无历史交接记录。当触发自动或手动续接后，新旧会话映射与交接归档路径会实时显示在此处。';
        box.replaceChildren(empty);
        return;
      }
      const frag = document.createDocumentFragment();
      for (const h of list) {
        const card = document.createElement('div');
        card.className = 'history-item';
        const top = document.createElement('div');
        top.className = 'history-top';
        const seqNum = Number((h && (h.handoffNumber || h.chainDepth)) || 0);
        if (seqNum > 0) {
          const numEl = document.createElement('span');
          numEl.className = 'num-chip';
          numEl.textContent = '续接 #' + Math.floor(seqNum);
          top.appendChild(numEl);
        }
        const chip = document.createElement('span');
        chip.className = 'id-chip';
        const oldId = String((h && h.oldConversationId) || '').slice(0, 8) || '--------';
        const newId = String((h && h.newConversationId) || '').slice(0, 8) || '--------';
        chip.textContent = oldId + ' → ' + newId;
        top.appendChild(chip);
        if (h && h.chainDepth) {
          const depth = document.createElement('span');
          depth.className = 'depth-chip';
          depth.textContent = '第 ' + h.chainDepth + ' 代';
          top.appendChild(depth);
        }
        card.appendChild(top);
        const hTitle = h && typeof h.title === 'string' ? h.title.trim() : '';
        if (hTitle) {
          const titleEl = document.createElement('div');
          titleEl.className = 'history-title';
          titleEl.textContent = hTitle;
          card.appendChild(titleEl);
        }
        const pathEl = document.createElement('div');
        pathEl.className = 'history-path';
        pathEl.textContent = String((h && h.archivePath) || '');
        card.appendChild(pathEl);
        frag.appendChild(card);
      }
      box.replaceChildren(frag);
    }

    function applyStatusTelemetry(data) {
      if (!data || !data.ok) return;
      const cfg = data.config || {};
      const snap = data.snapshot || null;
      const dec = data.decision || null;
      const lineage = data.lineage || {};
      const phase = phaseMeta(dec, cfg);

      const phasePill = document.getElementById('live-phase-pill');
      if (phasePill) {
        phasePill.textContent = phase.text;
        phasePill.className = 'badge ' + (phase.tone === 'danger' ? 'badge-danger' : phase.tone === 'warn' ? 'badge-warn' : phase.tone === 'muted' ? 'badge-muted' : 'badge-ok');
      }

      const hasSnap = Boolean(snap && (snap.exists || typeof snap.percent === 'number'));
      const pct = hasSnap && typeof snap.percent === 'number' ? Math.round(snap.percent) : 0;
      const cachePct = hasSnap && typeof snap.stepCacheHitPercent === 'number' ? Math.round(snap.stepCacheHitPercent) : 0;
      const sessCachePct = hasSnap && typeof snap.sessionCacheHitPercent === 'number' ? Math.round(snap.sessionCacheHitPercent || 0) : 0;
      const modelName = String((snap && (snap.modelDisplayName || snap.model)) || '').trim();
      const depth = dec && typeof dec.chainDepth === 'number' ? dec.chainDepth : Number(lineage.chainDepth || 0);
      const handoffNum = Number(lineage.handoffNumber || 0) > 0 ? Math.floor(Number(lineage.handoffNumber)) : 0;
      const relayText = handoffNum > 0
        ? '续接 #' + handoffNum + ' · 第 ' + depth + ' 代'
        : depth > 0
          ? '续接 #' + depth + ' · 第 ' + depth + ' 代'
          : '原会话 · 0 次续接';
      const warnPct = Math.min(98, Math.max(2, Number(cfg.warnPercent || 75)));
      const handoffPct = Math.min(98, Math.max(2, Number(cfg.handoffPercent || 85)));

      const ctxPctEl = document.getElementById('kpi-ctx-pct');
      const ctxSubEl = document.getElementById('kpi-ctx-sub');
      const cachePctEl = document.getElementById('kpi-cache-pct');
      const cacheSubEl = document.getElementById('kpi-cache-sub');
      const modelEl = document.getElementById('kpi-model');
      const chainEl = document.getElementById('kpi-chain');
      const policyEl = document.getElementById('kpi-policy');
      const policySubEl = document.getElementById('kpi-policy-sub');
      const barFill = document.getElementById('live-bar-fill');
      const warnTick = document.getElementById('live-warn-tick');
      const handoffTick = document.getElementById('live-handoff-tick');
      const thresholdText = document.getElementById('live-threshold-text');
      const cidInput = document.getElementById('act-cid');

      if (ctxPctEl) ctxPctEl.textContent = hasSnap ? pct + '%' : '--';
      if (ctxSubEl) ctxSubEl.textContent = hasSnap ? formatTokensShort(snap.usedTokens) + ' / ' + formatTokensShort(snap.maxTokens) + ' tokens' : '等待活跃会话采样';
      if (cachePctEl) cachePctEl.textContent = hasSnap ? cachePct + '%' : '--';
      if (cacheSubEl) cacheSubEl.textContent = hasSnap ? '本轮命中 · 累计 ' + sessCachePct + '%' : '等待首轮生成步';
      if (modelEl) {
        modelEl.textContent = modelName || '自动跟随';
        modelEl.title = modelName || '自动跟随当前窗口模型';
      }
      if (chainEl) chainEl.textContent = relayText;
      if (policyEl) policyEl.textContent = warnPct + '% / ' + handoffPct + '%';
      if (policySubEl) policySubEl.textContent = (cfg.mode === 'notify' ? '仅提醒模式' : '自动开新窗') + ' · ' + (cfg.switchBehavior === 'background' ? '后台静默' : '自动跳转');
      if (barFill) {
        barFill.style.width = (hasSnap ? Math.min(100, Math.max(0, pct)) : 0) + '%';
        barFill.setAttribute('data-tone', phase.tone === 'danger' ? 'danger' : phase.tone === 'warn' ? 'warn' : 'good');
      }
      if (warnTick) warnTick.style.left = warnPct + '%';
      if (handoffTick) handoffTick.style.left = handoffPct + '%';
      if (thresholdText) thresholdText.textContent = '预警线 ' + warnPct + '% · 自动交接线 ' + handoffPct + '%';
      if (cidInput && !cidInput.value.trim() && document.activeElement !== cidInput && snap && snap.conversationId) {
        cidInput.value = String(snap.conversationId);
      }

      const recent = Array.isArray(lineage.history) && lineage.history.length > 0
        ? lineage.history
        : Array.isArray(data.recentHandoffs)
        ? data.recentHandoffs
        : [];
      renderHistoryBox(recent);
    }

    async function refreshTelemetry() {
      const cidInput = document.getElementById('act-cid');
      const cid = cidInput ? cidInput.value.trim() : '';
      const qs = cid ? '?cid=' + encodeURIComponent(cid) : '';
      const daemonPill = document.getElementById('daemon-pill');
      const syncHint = document.getElementById('live-sync-hint');
      try {
        const res = await fetch('/api/status' + qs);
        const data = await res.json();
        if (data && data.ok) {
          applyStatusTelemetry(data);
          if (daemonPill) {
            daemonPill.className = 'badge badge-ok';
            const dot = document.createElement('span');
            dot.className = 'pulse-dot';
            dot.setAttribute('aria-hidden', 'true');
            daemonPill.replaceChildren(dot, document.createTextNode('守护进程在线'));
          }
          if (syncHint) {
            const now = new Date();
            const hh = String(now.getHours()).padStart(2, '0');
            const mm = String(now.getMinutes()).padStart(2, '0');
            const ss = String(now.getSeconds()).padStart(2, '0');
            syncHint.textContent = '遥测已同步 · ' + hh + ':' + mm + ':' + ss;
          }
        }
      } catch (_) {
        if (daemonPill) {
          daemonPill.className = 'badge badge-warn';
          daemonPill.textContent = '守护进程重连中';
        }
      }
    }

    async function postJson(path, body) {
      const res = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body) });
      return res.json();
    }

    document.getElementById('btn-save').addEventListener('click', async () => {
      try {
        const res = await postJson('/api/config', {
          enabled: document.getElementById('cfg-enabled').checked,
          mode: document.getElementById('cfg-mode').value,
          warnPercent: Number(warnEl.value),
          handoffPercent: Number(handoffEl.value),
          countdownSec: Number(countdownEl.value),
          switchBehavior: document.getElementById('cfg-switch').value,
          maxChainDepth: Number(document.getElementById('cfg-chain').value),
          copyToClipboard: document.getElementById('cfg-clip').checked,
          desktopNotify: document.getElementById('cfg-notify').checked,
        });
        if (res.ok) {
          if (res.config) {
            warnEl.value = String(res.config.warnPercent);
            document.getElementById('lbl-warn').textContent = res.config.warnPercent + '%';
            handoffEl.value = String(res.config.handoffPercent);
            document.getElementById('lbl-handoff').textContent = res.config.handoffPercent + '%';
            countdownEl.value = String(res.config.countdownSec);
            document.getElementById('lbl-countdown').textContent = res.config.countdownSec + 's';
          }
          setMsg('cfg-toast', '配置已保存并同步到所有已打开窗口', false);
          refreshTelemetry();
        } else {
          setMsg('cfg-toast', res.error || '保存失败', true);
        }
      } catch (err) {
        setMsg('cfg-toast', err.message || String(err), true);
      }
    });

    async function runAct(action) {
      const cid = document.getElementById('act-cid').value.trim();
      try {
        const res = await postJson('/api/action', { action, cid });
        if (res.ok) {
          setMsg('act-toast', action === 'copyBrief' ? '交接单已复制到剪贴板' : '操作成功：' + (res.newConversationId || action), false);
          refreshTelemetry();
        } else {
          setMsg('act-toast', res.error || '执行失败', true);
        }
      } catch (err) {
        setMsg('act-toast', err.message || String(err), true);
      }
    }

    document.getElementById('btn-sim').addEventListener('click', () => runAct('simulate'));
    document.getElementById('btn-copy').addEventListener('click', () => runAct('copyBrief'));
    document.getElementById('btn-trigger').addEventListener('click', () => runAct('triggerNow'));
    const btnRefreshStatus = document.getElementById('btn-refresh-status');
    if (btnRefreshStatus) btnRefreshStatus.addEventListener('click', () => refreshTelemetry());

    function summarizeCdpSync(lastSync) {
      if (!lastSync || typeof lastSync !== 'object') {
        return { ok: false, detail: '尚未完成首次聊天栏胶囊注入同步（守护进程启动后每 5 秒自动检测）' };
      }
      const errors = Array.isArray(lastSync.errors) ? lastSync.errors : [];
      if (lastSync.ok) {
        const mounted = Number(lastSync.mountedCount ?? lastSync.targets ?? 0);
        const total = Number(lastSync.targets ?? mounted);
        const injected = Number(lastSync.injectedCount ?? 0);
        const portSuffix = lastSync.port ? ' · 端口 ' + lastSync.port : '';
        const extra = injected > 0 ? '（本次新注入 ' + injected + '）' : '';
        return { ok: true, detail: '已挂载 ' + mounted + '/' + total + ' 个 Antigravity 窗口胶囊' + extra + portSuffix };
      }
      const errLines = [];
      if (lastSync.error) errLines.push(String(lastSync.error));
      for (const item of errors) {
        if (!item) continue;
        const prefix = item.targetUrl ? '[' + item.targetUrl + '] ' : '';
        errLines.push(prefix + (item.error || '注入失败'));
      }
      let reasonText = '等待 CDP 调试通道就绪';
      if (lastSync.reason === 'no_devtools_active_port') {
        reasonText = '未检测到 DevToolsActivePort（未开启 CDP 调试参数，无法向聊天栏注入胶囊）';
      } else if (lastSync.reason === 'cdp_unreachable') {
        reasonText = 'CDP 端口' + (lastSync.port ? ' ' + lastSync.port : '') + ' 不可达';
      } else if (Number(lastSync.targets || 0) === 0 && errors.length === 0) {
        reasonText = '已连上 CDP' + (lastSync.port ? ' (端口 ' + lastSync.port + ')' : '') + '，但未匹配到 Antigravity 聊天主窗口';
      } else if (errors.length > 0) {
        reasonText = '共 ' + (lastSync.targets || errors.length) + ' 个目标窗口，' + errors.length + ' 个注入异常';
      }
      return {
        ok: false,
        detail: errLines.length > 0 ? reasonText + '：' + errLines.join('；') : reasonText,
      };
    }

    document.getElementById('btn-doctor').addEventListener('click', async () => {
      try {
        const res = await fetch('/api/doctor', { headers: { 'X-Handoff-Token': BOOT.token } });
        const data = await res.json();
        const box = document.getElementById('doctor-list');
        if (!box || !data || !data.checks) return;
        const cdpSyncItem = summarizeCdpSync(data.checks.cdp && data.checks.cdp.lastSync);
        const rows = [
          ['Node.js 运行时 (>= 22.13)', data.checks.node || {}],
          ['LanguageServer RPC 连通性', data.checks.languageServer || {}],
          ['agentapi 兜底工具', data.checks.agentapi || {}],
          ['CDP 调试端口 (DevToolsActivePort)', data.checks.cdp || {}],
          ['聊天栏胶囊注入状态', cdpSyncItem],
          ['桌面启动器与 CDP/代理配置', data.checks.desktopEntry || {}],
          ['守护进程与桥接服务', data.checks.daemon || {}],
        ];
        let okCount = 0;
        const frag = document.createDocumentFragment();
        for (const [label, chk] of rows) {
          if (chk && chk.ok) okCount += 1;
          const row = document.createElement('div');
          row.className = 'doc-row';
          const left = document.createElement('div');
          left.className = 'doc-left';
          const dot = document.createElement('span');
          dot.className = 'status-dot ' + (chk.ok ? 'is-ok' : 'is-warn');
          dot.setAttribute('aria-hidden', 'true');
          const main = document.createElement('div');
          main.className = 'doc-main';
          const nameEl = document.createElement('span');
          nameEl.className = 'doc-name';
          nameEl.textContent = label;
          const detEl = document.createElement('span');
          detEl.className = 'doc-detail';
          detEl.textContent = chk.detail || (chk.ok ? '就绪' : '未就绪');
          main.appendChild(nameEl);
          main.appendChild(detEl);
          left.appendChild(dot);
          left.appendChild(main);
          const badge = document.createElement('span');
          badge.className = 'badge ' + (chk.ok ? 'badge-ok' : 'badge-warn');
          badge.textContent = chk.ok ? '正常' : '需注意';
          row.appendChild(left);
          row.appendChild(badge);
          frag.appendChild(row);
        }
        box.replaceChildren(frag);
        const summaryPill = document.getElementById('doctor-summary-pill');
        if (summaryPill) {
          summaryPill.className = 'badge ' + (okCount === rows.length ? 'badge-ok' : 'badge-warn');
          summaryPill.textContent = okCount + '/' + rows.length + ' 项正常';
        }
      } catch (_) {}
    });

    setInterval(() => {
      if (!document.hidden) refreshTelemetry();
    }, 3000);
  })();
  </script>
</body>
</html>`;
}
