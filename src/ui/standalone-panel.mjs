/**
 * Standalone Local Chinese Web Console Renderer for Antigravity Auto-Handoff.
 * Zero external CDN/network resources — 100% self-contained inline CSS & JS.
 */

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
  const badgeText = ok ? '🟢 正常' : '🟡 需注意';
  const detail = check && check.detail ? check.detail : ok ? '就绪' : '未就绪';
  return `<div class="doc-row">
    <div class="doc-main">
      <span class="doc-name">${escapeHtml(label)}</span>
      <span class="doc-detail">${escapeHtml(detail)}</span>
    </div>
    <span class="badge ${badgeClass}">${badgeText}</span>
  </div>`;
}

export function renderStandalonePanelHtml({ port, token, initialStatus = {}, doctorReport = null } = {}) {
  const cfg = initialStatus.config || {
    enabled: true,
    mode: 'auto',
    warnPercent: 75,
    handoffPercent: 85,
    countdownSec: 8,
    switchBehavior: 'navigate',
    maxChainDepth: 2,
    copyToClipboard: true,
    desktopNotify: true,
  };
  const checks = (doctorReport && doctorReport.checks) || {};
  const cdpSyncData =
    (checks.cdp && checks.cdp.lastSync) ||
    (initialStatus && initialStatus.daemon && initialStatus.daemon.cdp) ||
    null;
  const cdpSyncCheck = formatCdpSyncSummary(cdpSyncData);
  const lineage = initialStatus.lineage || {};
  const recentHandoffs = Array.isArray(lineage.history)
    ? lineage.history
    : Array.isArray(initialStatus.recentHandoffs)
    ? initialStatus.recentHandoffs
    : [];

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
<title>Antigravity 自动续接助手 · 控制台</title>
<style>
  :root {
    --bg: #f6f8fb;
    --card: #ffffff;
    --border: #e5e7eb;
    --ink: #111827;
    --muted: #6b7280;
    --accent: #2563eb;
    --accent-soft: #eff6ff;
    --ok: #059669;
    --ok-soft: #ecfdf5;
    --warn: #d97706;
    --warn-soft: #fffbeb;
    --danger: #dc2626;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0e1117;
      --card: #161b22;
      --border: #30363d;
      --ink: #f0f6fc;
      --muted: #8b949e;
      --accent: #3b82f6;
      --accent-soft: rgba(59, 130, 246, 0.14);
      --ok: #34d399;
      --ok-soft: rgba(52, 211, 153, 0.12);
      --warn: #fbbf24;
      --warn-soft: rgba(251, 191, 36, 0.12);
      --danger: #f87171;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px 16px 48px;
    background: var(--bg);
    color: var(--ink);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif;
    line-height: 1.5;
  }
  .container { max-width: 960px; margin: 0 auto; }
  .header {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    margin-bottom: 20px;
  }
  .header h1 { margin: 0; font-size: 22px; font-weight: 700; }
  .header .sub { color: var(--muted); font-size: 13px; margin-top: 2px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 16px; }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 16px 18px;
  }
  .card h2 {
    margin: 0 0 12px;
    font-size: 15px;
    font-weight: 600;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .doc-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 0;
    border-bottom: 1px solid var(--border);
    font-size: 13px;
  }
  .doc-row:last-child { border-bottom: none; }
  .doc-main { display: flex; flex-direction: column; min-width: 0; }
  .doc-name { font-weight: 600; }
  .doc-detail { color: var(--muted); font-size: 12px; word-break: break-all; }
  .badge {
    display: inline-flex;
    align-items: center;
    padding: 2px 9px;
    border-radius: 9999px;
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
  }
  .badge-ok { background: var(--ok-soft); color: var(--ok); }
  .badge-warn { background: var(--warn-soft); color: var(--warn); }
  .field { margin-bottom: 12px; }
  .field label { display: flex; justify-content: space-between; font-size: 13px; font-weight: 500; margin-bottom: 4px; }
  .field select, .field input[type="text"], .field input[type="number"] {
    width: 100%;
    padding: 7px 10px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--ink);
    font-size: 13px;
  }
  .field input[type="range"] { width: 100%; accent-color: var(--accent); }
  .row-check { display: flex; align-items: center; justify-content: space-between; padding: 6px 0; font-size: 13px; }
  .btn-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
  .btn {
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--ink);
    border-radius: 8px;
    padding: 7px 13px;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
  }
  .btn:hover { opacity: 0.9; }
  .btn-primary { background: var(--accent); border-color: transparent; color: #ffffff; font-weight: 600; }
  .toast { margin-top: 10px; font-size: 12.5px; color: var(--ok); min-height: 18px; }
  .history-list { font-size: 12.5px; color: var(--muted); }
  .history-item { padding: 7px 0; border-bottom: 1px solid var(--border); }
  .history-item:last-child { border-bottom: none; }
</style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div>
        <h1>Antigravity 自动续接助手 · 本地控制台</h1>
        <div class="sub">守护进程端口：${escapeHtml(String(port || '--'))} · 零注入损耗监控 · 100% 本地回环运行</div>
      </div>
      <span id="daemon-pill" class="badge badge-ok">守护进程在线</span>
    </div>

    <div class="grid">
      <section class="card">
        <h2>
          <span>绿灯环境体检表</span>
          <button type="button" class="btn" id="btn-doctor">重新体检</button>
        </h2>
        <div id="doctor-list">
          ${renderDoctorItem('Node.js 运行时 (>= 22.13)', checks.node)}
          ${renderDoctorItem('LanguageServer RPC 连通性', checks.languageServer)}
          ${renderDoctorItem('agentapi 兜底工具', checks.agentapi)}
          ${renderDoctorItem('CDP 调试端口 (DevToolsActivePort)', checks.cdp)}
          ${renderDoctorItem('聊天栏胶囊注入状态', cdpSyncCheck)}
          ${renderDoctorItem('桌面启动器与 CDP/代理配置', checks.desktopEntry)}
          ${renderDoctorItem('守护进程与桥接服务', checks.daemon)}
        </div>
      </section>

      <section class="card">
        <h2>自动续接参数设置</h2>
        <div class="row-check">
          <span>启用自动续接监控</span>
          <input type="checkbox" id="cfg-enabled" ${cfg.enabled !== false ? 'checked' : ''} />
        </div>
        <div class="field">
          <label><span>触发模式</span></label>
          <select id="cfg-mode">
            <option value="auto" ${cfg.mode === 'auto' ? 'selected' : ''}>自动开新窗（倒计时后自动续跑）</option>
            <option value="notify" ${cfg.mode === 'notify' ? 'selected' : ''}>仅提醒（到阈值弹横幅由我手动点）</option>
          </select>
        </div>
        <div class="field">
          <label><span>预警阈值</span><span id="lbl-warn">${escapeHtml(String(cfg.warnPercent))}%</span></label>
          <input type="range" id="cfg-warn" min="5" max="95" value="${escapeHtml(String(cfg.warnPercent))}" />
        </div>
        <div class="field">
          <label><span>自动交接阈值</span><span id="lbl-handoff">${escapeHtml(String(cfg.handoffPercent))}%</span></label>
          <input type="range" id="cfg-handoff" min="10" max="98" value="${escapeHtml(String(cfg.handoffPercent))}" />
        </div>
        <div class="field">
          <label><span>倒计时秒数 (3~60s)</span><span id="lbl-countdown">${escapeHtml(String(cfg.countdownSec))}s</span></label>
          <input type="range" id="cfg-countdown" min="3" max="60" value="${escapeHtml(String(cfg.countdownSec))}" />
        </div>
        <div class="field">
          <label><span>开新窗后跳转行为</span></label>
          <select id="cfg-switch">
            <option value="navigate" ${cfg.switchBehavior === 'navigate' ? 'selected' : ''}>自动跳转到新窗口（推荐）</option>
            <option value="background" ${cfg.switchBehavior === 'background' ? 'selected' : ''}>后台静默创建，不打断当前浏览</option>
          </select>
        </div>
        <div class="field">
          <label><span>连续无人接管熔断上限 (次)</span></label>
          <input type="number" id="cfg-chain" min="1" max="10" value="${escapeHtml(String(cfg.maxChainDepth ?? 2))}" />
        </div>
        <div class="row-check">
          <span>同时复制到剪贴板兜底</span>
          <input type="checkbox" id="cfg-clip" ${cfg.copyToClipboard !== false ? 'checked' : ''} />
        </div>
        <div class="row-check">
          <span>发送系统桌面通知</span>
          <input type="checkbox" id="cfg-notify" ${cfg.desktopNotify !== false ? 'checked' : ''} />
        </div>
        <div class="btn-row">
          <button type="button" class="btn btn-primary" id="btn-save">保存配置</button>
        </div>
        <div id="cfg-toast" class="toast"></div>
      </section>

      <section class="card">
        <h2>快速演练与会话操作</h2>
        <div class="field">
          <label><span>目标会话 ID（留空自动取当前活跃会话）</span></label>
          <input type="text" id="act-cid" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" value="${escapeHtml(String((initialStatus.snapshot && initialStatus.snapshot.conversationId) || ''))}" />
        </div>
        <div class="btn-row">
          <button type="button" class="btn" id="btn-sim">模拟 8 秒倒计时演练</button>
          <button type="button" class="btn" id="btn-copy">仅生成并复制交接单</button>
          <button type="button" class="btn btn-primary" id="btn-trigger">立即开新窗续跑</button>
        </div>
        <div id="act-toast" class="toast"></div>
      </section>

      <section class="card">
        <h2>历史交接记录与接力链</h2>
        <div id="history-box" class="history-list">
          ${recentHandoffs.length === 0
            ? '<div>暂无历史交接记录。当触发自动或手动续接后，交接单路径与新旧会话映射会显示在此处。</div>'
            : recentHandoffs
                .map(
                  (h) =>
                    `<div class="history-item"><div><strong>${escapeHtml(String(h.oldConversationId || '').slice(0, 8))} → ${escapeHtml(String(h.newConversationId || '').slice(0, 8))}</strong></div><div>${escapeHtml(h.archivePath || '')}</div></div>`
                )
                .join('')}
        </div>
      </section>
    </div>
  </div>
  <script>
  (() => {
    const BOOT = ${safeJsonForHtml(bootstrapData)};
    const headers = { 'Content-Type': 'application/json', 'X-Handoff-Token': BOOT.token };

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
        if (res.ok) setMsg('cfg-toast', '配置已保存并同步到所有已打开窗口', false);
        else setMsg('cfg-toast', res.error || '保存失败', true);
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
        const frag = document.createDocumentFragment();
        for (const [label, chk] of rows) {
          const row = document.createElement('div');
          row.className = 'doc-row';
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
          const badge = document.createElement('span');
          badge.className = 'badge ' + (chk.ok ? 'badge-ok' : 'badge-warn');
          badge.textContent = chk.ok ? '🟢 正常' : '🟡 需注意';
          row.appendChild(main);
          row.appendChild(badge);
          frag.appendChild(row);
        }
        box.replaceChildren(frag);
      } catch (_) {}
    });
  })();
  </script>
</body>
</html>`;
}
