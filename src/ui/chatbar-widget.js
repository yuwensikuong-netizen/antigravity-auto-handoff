/**
 * Antigravity Auto-Handoff Chatbar Widget (Shadow DOM + Pure DOM API)
 *
 * Security & Trusted Types Compliance:
 * - Strictly uses document.createElement, document.createTextNode, textContent, setAttribute, and ShadowRoot.
 * - Zero markup string parsing sinks anywhere in this file.
 * - Isolated inside Shadow DOM so host themes and i18n text walkers cannot corrupt controls.
 */
(function (globalScope) {
  'use strict';

  var INPUT_BOX_ID = 'antigravity.agentSidePanelInputBox';
  var PILL_ID = 'ag-auto-handoff-pill';
  var POPOVER_ID = 'ag-auto-handoff-popover';
  var BANNER_ID = 'ag-auto-handoff-banner';
  var LIVE_METRICS_PILL_ID = 'ag-live-metrics-pill';
  var WIDGET_VERSION = '1.2.0';
  var RELEASE_VERSION = 'v1.0.0';
  var SETTINGS_STYLE_ID = 'ag-auto-handoff-settings-style';
  var SETTINGS_NAV_DIVIDER_ID = 'ag-handoff-settings-nav-divider';
  var SETTINGS_NAV_WRAP_ID = 'ag-handoff-settings-nav-wrap';
  var SETTINGS_NAV_BTN_ID = 'ag-handoff-settings-nav-btn';
  var SETTINGS_PANE_ID = 'ag-auto-handoff-settings-pane';
  var CODEX_SETTINGS_WRAP_ID = 'ag-settings-nav-wrap';
  var UUID_ROUTE_RE = /\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f-]{36})/i;
  var STRICT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  function hasAnyClass(el, names) {
    if (!el) return false;
    try {
      if (el.classList && typeof el.classList.contains === 'function') {
        for (var i = 0; i < names.length; i++) {
          if (el.classList.contains(names[i])) return true;
        }
      } else if (typeof el.className === 'string' && el.className) {
        var tokens = el.className.split(/\s+/);
        for (var j = 0; j < names.length; j++) {
          if (tokens.indexOf(names[j]) !== -1) return true;
        }
      }
    } catch (_) {}
    return false;
  }

  function detectDarkTheme(doc) {
    try {
      var htmlEl = doc && doc.documentElement;
      var bodyEl = doc && doc.body;
      var mode = htmlEl && htmlEl.getAttribute && htmlEl.getAttribute('data-ag-theme-mode');
      if (mode === 'dark') return true;
      if (mode === 'light') return false;
      var dataTheme =
        (bodyEl && bodyEl.getAttribute && bodyEl.getAttribute('data-theme')) ||
        (htmlEl && htmlEl.getAttribute && htmlEl.getAttribute('data-theme'));
      if (dataTheme === 'dark') return true;
      if (dataTheme === 'light') return false;
      var darkClasses = ['dark', 'dark-theme', 'theme-dark', 'vscode-dark', 'vscode-high-contrast'];
      var lightClasses = ['theme-light', 'light-theme', 'vscode-light'];
      if (hasAnyClass(bodyEl, darkClasses) || hasAnyClass(htmlEl, darkClasses)) return true;
      if (hasAnyClass(bodyEl, lightClasses) || hasAnyClass(htmlEl, lightClasses)) return false;
      if (globalScope.matchMedia && globalScope.matchMedia('(prefers-color-scheme: dark)').matches) return true;
    } catch (_) {}
    return false;
  }

  function isWorkbenchLocation(loc) {
    if (!loc) return false;
    try {
      var proto = String(loc.protocol || '').toLowerCase();
      if (proto === 'vscode-file:' || proto === 'file:') return true;
      var href = String(loc.href || '').toLowerCase();
      if (href.indexOf('vscode-file:') === 0 || href.indexOf('file:') === 0) return true;
      var pathname = String(loc.pathname || '').toLowerCase();
      if (/\/workbench[^/]*\.html$/i.test(pathname)) return true;
    } catch (_) {}
    return false;
  }

  function hasAttr(el, attrName) {
    if (!el) return false;
    try {
      if (typeof el.hasAttribute === 'function') return el.hasAttribute(attrName);
      if (typeof el.getAttribute === 'function') return el.getAttribute(attrName) !== null;
    } catch (_) {}
    return false;
  }

  function closestByAttr(el, attrName, attrValue) {
    var cur = el;
    while (cur) {
      if (attrValue === undefined) {
        if (hasAttr(cur, attrName)) return cur;
      } else if (cur.getAttribute && cur.getAttribute(attrName) === attrValue) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function isExcludedComposerEl(el) {
    if (!el) return false;
    try {
      if (
        closestByAttr(el, 'data-testid', 'side-question-tab-content') ||
        closestByAttr(el, 'data-testid', 'side-question-tab-composer') ||
        closestByAttr(el, 'data-testid', 'subagent-tab-composer') ||
        closestByAttr(el, 'data-testid', 'voice-dock-composer') ||
        closestByAttr(el, 'data-side-panel-composer')
      ) {
        return true;
      }
    } catch (_) {}
    return false;
  }

  function isInUnfocusedPane(el) {
    if (!el) return false;
    try {
      var pane = closestByAttr(el, 'data-pane-id');
      if (!pane) return false;
      return hasAttr(pane, 'data-pane-unfocused');
    } catch (_) {}
    return false;
  }

  function isElementVisible(el) {
    if (!el) return false;
    try {
      if (el.style && (el.style.display === 'none' || el.style.visibility === 'hidden')) {
        return false;
      }
      if (typeof el.checkVisibility === 'function') {
        if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
          return false;
        }
      }
      if (typeof globalScope.getComputedStyle === 'function') {
        var cs = globalScope.getComputedStyle(el);
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0')) {
          return false;
        }
      }
      if (typeof el.getBoundingClientRect === 'function') {
        var r = el.getBoundingClientRect();
        if (r) {
          var w = Number(r.width || 0);
          var h = Number(r.height || 0);
          if (w <= 0 || h <= 0) return false;
          var vw = globalScope.innerWidth || 0;
          var vh = globalScope.innerHeight || 0;
          if (vw > 0 && vh > 0) {
            var left = Number(r.left || 0);
            var top = Number(r.top || 0);
            var right = typeof r.right === 'number' ? r.right : left + w;
            var bottom = typeof r.bottom === 'number' ? r.bottom : top + h;
            if (right <= 0 || bottom <= 0 || left >= vw || top >= vh) {
              return false;
            }
          }
        }
      }
    } catch (_) {}
    return true;
  }

  function extractContextIds(doc, loc, activeAnchorEl) {
    var cid = '';
    var projectId = '';
    try {
      // 1. Authoritative for split panes: ancestor conversation-view of the active composer
      if (activeAnchorEl) {
        var activeView = closestByAttr(activeAnchorEl, 'data-testid', 'conversation-view');
        var activeCid = activeView && activeView.getAttribute ? String(activeView.getAttribute('data-cascade-id') || '').trim() : '';
        if (STRICT_UUID_RE.test(activeCid)) {
          cid = activeCid;
        }
      }

      var pathname = String((loc && loc.pathname) || '');
      // 2. Route URL /c/<uuid>
      if (!cid) {
        var m = pathname.match(UUID_ROUTE_RE);
        if (m && m[1]) cid = m[1];
      }

      // 3. Fallback to visible focused conversation-view in DOM (avoiding stale views on home greeting)
      if (!cid && doc && doc.querySelectorAll) {
        var isHomeGreeting =
          pathname === '/' ||
          pathname === '/home' ||
          Boolean(
            doc.querySelector &&
              doc.querySelector(
                '[data-testid="home-greeting"], [data-testid="greeting-view"], [data-testid="greeting-screen"], [data-testid="greeting-container"], [data-testid="greeting"], [data-testid="new-conversation-greeting"]'
              )
          );
        var views = doc.querySelectorAll('[data-testid="conversation-view"]');
        var bestViewCid = '';
        var bestViewScore = -1;
        for (var i = 0; i < views.length; i++) {
          var v = views[i];
          var vCid = v && v.getAttribute ? String(v.getAttribute('data-cascade-id') || '').trim() : '';
          if (!STRICT_UUID_RE.test(vCid)) continue;
          if (!isElementVisible(v)) continue;
          var vScore = isInUnfocusedPane(v) ? 10 : 100;
          if (vScore > bestViewScore) {
            bestViewScore = vScore;
            bestViewCid = vCid;
          }
        }
        if (bestViewCid && (!isHomeGreeting || bestViewScore >= 100)) {
          cid = bestViewCid;
        }
      }

      var search = String((loc && loc.search) || '');
      if (search && typeof URLSearchParams === 'function') {
        projectId = new URLSearchParams(search).get('project') || '';
      } else if (search) {
        var pm = search.match(/[?&]project=([^&]+)/);
        if (pm && pm[1]) projectId = decodeURIComponent(pm[1]);
      }
    } catch (_) {}
    return { cid: cid, projectId: projectId };
  }

  function scoreComposerCandidate(el) {
    var score = 0;
    var pane = closestByAttr(el, 'data-pane-id');
    if (pane) {
      score += hasAttr(pane, 'data-pane-unfocused') ? 10 : 100;
    } else {
      score += 60;
    }
    if (el.id === INPUT_BOX_ID) score += 20;
    if (el.querySelector && (el.querySelector('.agy-composer-footer') || el.querySelector('[data-agent-composer-root]'))) {
      score += 25;
    }
    if (hasAnyClass(el, ['agy-composer-footer']) || hasAttr(el, 'data-agent-composer-root')) {
      score += 15;
    }
    if (el.querySelector && el.querySelector('[data-testid="model-selector-trigger"]')) {
      score += 15;
    }
    if (
      closestByAttr(el, 'data-testid', 'conversation-view') ||
      closestByAttr(el, 'data-testid', 'agent-input-box') ||
      closestByAttr(el, 'data-media-drop-scope')
    ) {
      score += 10;
    }
    return score;
  }

  function findInputBox(doc) {
    if (!doc) return null;
    try {
      var candidates = [];
      function pushUnique(el) {
        if (!el || candidates.indexOf(el) !== -1) return;
        candidates.push(el);
      }

      if (doc.querySelectorAll) {
        var boxes = doc.querySelectorAll('[id="' + INPUT_BOX_ID + '"]');
        for (var i = 0; i < boxes.length; i++) pushUnique(boxes[i]);

        var testIdBoxes = doc.querySelectorAll('[data-testid="agent-input-box"]');
        for (var j = 0; j < testIdBoxes.length; j++) {
          var inner = testIdBoxes[j].querySelector && testIdBoxes[j].querySelector('[id="' + INPUT_BOX_ID + '"]');
          pushUnique(inner || testIdBoxes[j]);
        }

        var footers = doc.querySelectorAll('.agy-composer-footer, [data-agent-composer-root]');
        for (var k = 0; k < footers.length; k++) {
          var f = footers[k];
          var hostBox =
            closestByAttr(f, 'id', INPUT_BOX_ID) ||
            closestByAttr(f, 'data-testid', 'agent-input-box') ||
            closestByAttr(f, 'data-media-drop-scope') ||
            f.parentElement ||
            f;
          pushUnique(hostBox);
        }
      }
      if (candidates.length === 0 && doc.getElementById) {
        var byId = doc.getElementById(INPUT_BOX_ID);
        if (byId) pushUnique(byId);
      }

      var best = null;
      var bestScore = -1;
      for (var c = 0; c < candidates.length; c++) {
        var cand = candidates[c];
        if (isExcludedComposerEl(cand)) continue;
        if (!isElementVisible(cand)) continue;
        var sc = scoreComposerCandidate(cand);
        if (sc > bestScore) {
          bestScore = sc;
          best = cand;
        }
      }
      return best;
    } catch (_) {
      return null;
    }
  }

  function isMetricsPillEl(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.id === LIVE_METRICS_PILL_ID || el.id === 'ag-side-metrics-pill' || el.id === PILL_ID) return true;
    return hasAnyClass(el, ['ag-live-metrics-pill']);
  }

  function getToolbarChildren(el) {
    var out = [];
    if (!el || !el.children) return out;
    for (var i = 0; i < el.children.length; i++) {
      var ch = el.children[i];
      if (!isMetricsPillEl(ch)) out.push(ch);
    }
    return out;
  }

  function findInputToolbarContext(inputBox, doc) {
    if (!inputBox && !doc) return null;

    function extractPair(candidate, requiredAnchor) {
      if (!candidate || isMetricsPillEl(candidate) || isExcludedComposerEl(candidate)) {
        return null;
      }
      var kids = getToolbarChildren(candidate);
      if (kids.length === 0) return null;
      var leftGroup = kids[0];
      var rightGroup = kids.length >= 2 ? kids[kids.length - 1] : null;
      if (!leftGroup) return null;
      if (requiredAnchor) {
        if (!rightGroup || leftGroup === rightGroup) return null;
        if (!leftGroup.contains || !leftGroup.contains(requiredAnchor)) return null;
      }
      return { row: candidate, leftGroup: leftGroup, rightGroup: rightGroup };
    }

    // 1. Prefer direct .agy-composer-footer / [data-agent-composer-root] inside inputBox
    if (inputBox) {
      if (hasAnyClass(inputBox, ['agy-composer-footer']) || hasAttr(inputBox, 'data-agent-composer-root')) {
        var selfCtx = extractPair(inputBox, null);
        if (selfCtx) return selfCtx;
      }
      if (inputBox.querySelectorAll) {
        var localFooters = inputBox.querySelectorAll('.agy-composer-footer, [data-agent-composer-root]');
        for (var f = 0; f < localFooters.length; f++) {
          if (!isElementVisible(localFooters[f])) continue;
          var footerCtx = extractPair(localFooters[f], null);
          if (footerCtx) return footerCtx;
        }
      }

      // 2. Fallback: walk upward from model-selector-trigger inside inputBox
      var modelTrigger = inputBox.querySelector && inputBox.querySelector('[data-testid="model-selector-trigger"]');
      if (modelTrigger) {
        var explicitRow =
          closestByAttr(modelTrigger, 'data-agent-composer-root') ||
          (modelTrigger.closest && modelTrigger.closest('.agy-composer-footer'));
        if (explicitRow && inputBox.contains && inputBox.contains(explicitRow)) {
          var explicitCtx = extractPair(explicitRow, modelTrigger);
          if (explicitCtx) return explicitCtx;
        }
        var row = modelTrigger.parentElement;
        var best = null;
        for (var i = 0; i < 12 && row && row !== inputBox; i++, row = row.parentElement) {
          if (!inputBox.contains || !inputBox.contains(row)) break;
          var ctx = extractPair(row, modelTrigger);
          if (ctx) best = ctx;
        }
        if (best) return best;
      }
    }

    // 3. Document-level fallback directly on visible .agy-composer-footer / [data-agent-composer-root]
    if (doc && doc.querySelectorAll) {
      var docFooters = doc.querySelectorAll('.agy-composer-footer, [data-agent-composer-root]');
      var bestDocCtx = null;
      var bestDocScore = -1;
      for (var d = 0; d < docFooters.length; d++) {
        var df = docFooters[d];
        if (isExcludedComposerEl(df) || !isElementVisible(df)) continue;
        var dfCtx = extractPair(df, null);
        if (!dfCtx) continue;
        var dfScore = scoreComposerCandidate(df);
        if (dfScore > bestDocScore) {
          bestDocScore = dfScore;
          bestDocCtx = dfCtx;
        }
      }
      if (bestDocCtx) return bestDocCtx;
    }

    return null;
  }

  function createEl(doc, tag, className, text) {
    var el = doc.createElement(tag);
    if (className) el.className = className;
    if (typeof text === 'string') el.textContent = text;
    return el;
  }

  function formatTokensShort(n) {
    var num = Number(n) || 0;
    if (num >= 1000000) return (num / 1000000).toFixed(2) + 'M';
    if (num >= 1000) return (num / 1000).toFixed(1) + 'K';
    return String(Math.round(num));
  }

  var THEME_VARS_CSS = [
    ':host {',
    '  --ah-bg: rgba(255, 255, 255, 0.94);',
    '  --ah-bg-solid: #ffffff;',
    '  --ah-surface: #f5f7fb;',
    '  --ah-surface-elevated: #ffffff;',
    '  --ah-border: rgba(15, 23, 42, 0.095);',
    '  --ah-border-strong: rgba(15, 23, 42, 0.16);',
    '  --ah-inner-glow: inset 0 1px 0 rgba(255, 255, 255, 0.85);',
    '  --ah-ink: #0f172a;',
    '  --ah-muted: #5b6476;',
    '  --ah-accent: #2563eb;',
    '  --ah-accent-2: #4f46e5;',
    '  --ah-accent-soft: rgba(37, 99, 235, 0.1);',
    '  --ah-accent-ring: rgba(37, 99, 235, 0.22);',
    '  --ah-accent-ink: #ffffff;',
    '  --ah-good: #059669;',
    '  --ah-good-soft: rgba(5, 150, 105, 0.11);',
    '  --ah-warn: #d97706;',
    '  --ah-warn-soft: rgba(217, 119, 6, 0.12);',
    '  --ah-danger: #dc2626;',
    '  --ah-danger-soft: rgba(220, 38, 38, 0.12);',
    '  --ah-pill-bg: rgba(15, 23, 42, 0.04);',
    '  --ah-pill-hover: rgba(15, 23, 42, 0.085);',
    '  --ah-switch-off: rgba(15, 23, 42, 0.16);',
    '  --ah-track: rgba(15, 23, 42, 0.09);',
    '  --ah-shadow: 0 16px 40px rgba(15, 23, 42, 0.14), 0 2px 8px rgba(15, 23, 42, 0.06);',
    '  --ah-card-shadow: 0 1px 2px rgba(15, 23, 42, 0.04), 0 4px 12px rgba(15, 23, 42, 0.03);',
    '  --ah-mono: "JetBrains Mono", "SFMono-Regular", ui-monospace, Menlo, Consolas, monospace;',
    '  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", sans-serif;',
    '  font-size: 12px;',
    '  line-height: 1.45;',
    '  color: var(--ah-ink);',
    '  -webkit-font-smoothing: antialiased;',
    '}',
    ':host([data-theme="dark"]) {',
    '  --ah-bg: rgba(17, 21, 29, 0.94);',
    '  --ah-bg-solid: #131822;',
    '  --ah-surface: rgba(255, 255, 255, 0.035);',
    '  --ah-surface-elevated: rgba(255, 255, 255, 0.055);',
    '  --ah-border: rgba(255, 255, 255, 0.1);',
    '  --ah-border-strong: rgba(255, 255, 255, 0.18);',
    '  --ah-inner-glow: inset 0 1px 0 rgba(255, 255, 255, 0.07);',
    '  --ah-ink: #f1f5f9;',
    '  --ah-muted: #94a3b8;',
    '  --ah-accent: #3b82f6;',
    '  --ah-accent-2: #6366f1;',
    '  --ah-accent-soft: rgba(59, 130, 246, 0.16);',
    '  --ah-accent-ring: rgba(59, 130, 246, 0.28);',
    '  --ah-accent-ink: #ffffff;',
    '  --ah-good: #34d399;',
    '  --ah-good-soft: rgba(52, 211, 153, 0.14);',
    '  --ah-warn: #fbbf24;',
    '  --ah-warn-soft: rgba(251, 191, 36, 0.14);',
    '  --ah-danger: #f87171;',
    '  --ah-danger-soft: rgba(248, 113, 113, 0.16);',
    '  --ah-pill-bg: rgba(255, 255, 255, 0.06);',
    '  --ah-pill-hover: rgba(255, 255, 255, 0.12);',
    '  --ah-switch-off: rgba(255, 255, 255, 0.18);',
    '  --ah-track: rgba(255, 255, 255, 0.1);',
    '  --ah-shadow: 0 20px 48px rgba(0, 0, 0, 0.62), 0 2px 12px rgba(0, 0, 0, 0.36);',
    '  --ah-card-shadow: 0 1px 2px rgba(0, 0, 0, 0.25), inset 0 1px 0 rgba(255, 255, 255, 0.05);',
    '}',
    '*, *::before, *::after { box-sizing: border-box; }',
    '.ah-switch {',
    '  position: relative;',
    '  display: inline-flex;',
    '  align-items: center;',
    '  cursor: pointer;',
    '  user-select: none;',
    '  flex-shrink: 0;',
    '}',
    '.ah-switch-input {',
    '  position: absolute;',
    '  opacity: 0;',
    '  width: 0;',
    '  height: 0;',
    '  margin: 0;',
    '  pointer-events: none;',
    '}',
    '.ah-switch-track {',
    '  width: 36px;',
    '  height: 20px;',
    '  border-radius: 9999px;',
    '  background: var(--ah-switch-off);',
    '  border: 1px solid var(--ah-border);',
    '  padding: 2px;',
    '  display: inline-flex;',
    '  align-items: center;',
    '  transition: background 180ms cubic-bezier(0.2, 0.8, 0.2, 1), border-color 180ms ease, box-shadow 180ms ease;',
    '}',
    '.ah-switch-thumb {',
    '  width: 14px;',
    '  height: 14px;',
    '  border-radius: 50%;',
    '  background: #ffffff;',
    '  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.32);',
    '  transition: transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1);',
    '}',
    '.ah-switch-input:checked + .ah-switch-track {',
    '  background: linear-gradient(135deg, var(--ah-accent), var(--ah-accent-2));',
    '  border-color: transparent;',
    '}',
    '.ah-switch-input:checked + .ah-switch-track .ah-switch-thumb {',
    '  transform: translateX(16px);',
    '}',
    '.ah-switch-input:focus-visible + .ah-switch-track {',
    '  box-shadow: 0 0 0 3px var(--ah-accent-ring);',
    '}',
    '.ah-switch:hover .ah-switch-track {',
    '  border-color: var(--ah-border-strong);',
    '}',
    'input[type="range"].ah-range {',
    '  -webkit-appearance: none;',
    '  appearance: none;',
    '  width: 100%;',
    '  height: 6px;',
    '  border-radius: 9999px;',
    '  background: var(--ah-track);',
    '  outline: none;',
    '  cursor: pointer;',
    '  margin: 4px 0 2px;',
    '}',
    'input[type="range"].ah-range::-webkit-slider-thumb {',
    '  -webkit-appearance: none;',
    '  appearance: none;',
    '  width: 15px;',
    '  height: 15px;',
    '  border-radius: 50%;',
    '  background: linear-gradient(135deg, var(--ah-accent), var(--ah-accent-2));',
    '  border: 2px solid var(--ah-bg-solid);',
    '  box-shadow: 0 1px 4px rgba(37, 99, 235, 0.42);',
    '  transition: transform 140ms ease, box-shadow 140ms ease;',
    '}',
    'input[type="range"].ah-range::-webkit-slider-thumb:hover {',
    '  transform: scale(1.12);',
    '  box-shadow: 0 0 0 4px var(--ah-accent-ring);',
    '}',
    'input[type="range"].ah-range::-moz-range-thumb {',
    '  width: 15px;',
    '  height: 15px;',
    '  border-radius: 50%;',
    '  background: linear-gradient(135deg, var(--ah-accent), var(--ah-accent-2));',
    '  border: 2px solid var(--ah-bg-solid);',
    '  box-shadow: 0 1px 4px rgba(37, 99, 235, 0.42);',
    '}',
  ].join('\n');

  var PILL_CSS = [
    THEME_VARS_CSS,
    ':host { display: inline-flex; align-items: center; flex: 0 1 auto; min-width: 0; max-width: 100%; margin-left: 5px; vertical-align: middle; }',
    '.ah-pill-btn {',
    '  display: inline-flex; align-items: center; gap: 6px; height: 23px; padding: 0 9px;',
    '  max-width: 100%; overflow: hidden;',
    '  border-radius: 9999px; border: 1px solid var(--ah-border);',
    '  background: var(--ah-pill-bg); box-shadow: var(--ah-inner-glow);',
    '  backdrop-filter: blur(10px);',
    '  color: var(--ah-ink); font-family: inherit; font-size: 11px; font-weight: 500;',
    '  font-variant-numeric: tabular-nums; white-space: nowrap; cursor: pointer;',
    '  transition: background 150ms ease, border-color 150ms ease, transform 150ms ease, box-shadow 150ms ease;',
    '}',
    '.ah-pill-btn:hover { background: var(--ah-pill-hover); border-color: var(--ah-border-strong); transform: translateY(-0.5px); }',
    '.ah-pill-btn:active { transform: translateY(0); }',
    '.ah-pill-btn:focus-visible { outline: 2px solid var(--ah-accent); outline-offset: 1px; }',
    '.ah-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; letter-spacing: -0.01em; }',
    '.ah-dot { width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; background: var(--ah-good); box-shadow: 0 0 0 2px var(--ah-good-soft); transition: background 180ms ease; }',
    '.ah-dot[data-tone="warn"] { background: var(--ah-warn); box-shadow: 0 0 0 2px var(--ah-warn-soft); }',
    '.ah-dot[data-tone="danger"] { background: var(--ah-danger); box-shadow: 0 0 0 3px var(--ah-danger-soft); animation: ah-pulse 1.1s ease-in-out infinite; }',
    '.ah-dot[data-tone="muted"] { background: var(--ah-muted); box-shadow: none; }',
    '@keyframes ah-pulse { 0%, 100% { opacity: 0.45; transform: scale(0.92); } 50% { opacity: 1; transform: scale(1.1); } }',
  ].join('\n');

  var POPOVER_CSS = [
    THEME_VARS_CSS,
    ':host { position: fixed; z-index: 2147483646; width: 356px; max-width: calc(100vw - 24px); }',
    '.ah-card {',
    '  background: var(--ah-bg); border: 1px solid var(--ah-border-strong); border-radius: 14px;',
    '  box-shadow: var(--ah-shadow), var(--ah-inner-glow); padding: 14px 15px;',
    '  backdrop-filter: blur(20px) saturate(1.25);',
    '  animation: ah-pop-in 150ms cubic-bezier(0.16, 1, 0.3, 1);',
    '}',
    '@keyframes ah-pop-in { from { opacity: 0; transform: translateY(5px) scale(0.985); } to { opacity: 1; transform: translateY(0) scale(1); } }',
    '.ah-hdr { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 11px; }',
    '.ah-title-wrap { display: flex; align-items: center; gap: 8px; font-weight: 600; font-size: 13px; letter-spacing: -0.015em; min-width: 0; }',
    '.ah-brand-mark {',
    '  width: 22px; height: 22px; border-radius: 7px; flex-shrink: 0;',
    '  display: inline-flex; align-items: center; justify-content: center;',
    '  background: linear-gradient(135deg, rgba(37, 99, 235, 0.16), rgba(5, 150, 105, 0.16));',
    '  border: 1px solid var(--ah-border); color: var(--ah-accent);',
    '}',
    '.ah-badge {',
    '  display: inline-flex; align-items: center; gap: 5px;',
    '  padding: 2px 8px; border-radius: 9999px; font-size: 10.5px; font-weight: 600;',
    '  background: var(--ah-surface); border: 1px solid var(--ah-border); color: var(--ah-muted);',
    '  white-space: nowrap;',
    '}',
    '.ah-badge[data-tone="good"] { background: var(--ah-good-soft); border-color: transparent; color: var(--ah-good); }',
    '.ah-badge[data-tone="warn"] { background: var(--ah-warn-soft); border-color: transparent; color: var(--ah-warn); }',
    '.ah-badge[data-tone="danger"] { background: var(--ah-danger-soft); border-color: transparent; color: var(--ah-danger); }',
    '.ah-close {',
    '  border: 1px solid transparent; background: transparent; color: var(--ah-muted); cursor: pointer;',
    '  width: 24px; height: 24px; display: inline-flex; align-items: center; justify-content: center;',
    '  font-size: 16px; line-height: 1; padding: 0; border-radius: 7px; transition: background 140ms ease, color 140ms ease;',
    '}',
    '.ah-close:hover { background: var(--ah-pill-hover); color: var(--ah-ink); }',
    '.ah-metrics {',
    '  background: var(--ah-surface); border: 1px solid var(--ah-border); border-radius: 10px;',
    '  padding: 10px 11px; margin-bottom: 11px; box-shadow: var(--ah-card-shadow);',
    '}',
    '.ah-metric-row { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 11.5px; margin-bottom: 5px; font-variant-numeric: tabular-nums; }',
    '.ah-metric-row:last-child { margin-bottom: 0; }',
    '.ah-metric-val { font-weight: 600; color: var(--ah-ink); text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 210px; }',
    '.ah-muted { color: var(--ah-muted); }',
    '.ah-bar-track { position: relative; width: 100%; height: 6px; border-radius: 9999px; background: var(--ah-track); overflow: hidden; margin: 6px 0 8px; }',
    '.ah-bar-fill { height: 100%; border-radius: 9999px; background: linear-gradient(90deg, #059669, #34d399); transition: width 240ms cubic-bezier(0.2, 0.8, 0.2, 1), background 200ms ease; }',
    '.ah-bar-fill[data-tone="warn"] { background: linear-gradient(90deg, #d97706, #fbbf24); }',
    '.ah-bar-fill[data-tone="danger"] { background: linear-gradient(90deg, #dc2626, #f87171); }',
    '.ah-bar-tick { position: absolute; top: 0; bottom: 0; width: 1.5px; background: var(--ah-ink); opacity: 0.28; pointer-events: none; }',
    '.ah-ctrl-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 9px; font-size: 12px; font-weight: 500; }',
    '.ah-seg { display: inline-flex; padding: 2px; gap: 2px; background: var(--ah-surface); border: 1px solid var(--ah-border); border-radius: 8px; }',
    '.ah-seg button {',
    '  border: none; background: transparent; color: var(--ah-muted); font-size: 11px; font-weight: 500;',
    '  padding: 4px 9px; border-radius: 6px; cursor: pointer; font-family: inherit;',
    '  transition: background 140ms ease, color 140ms ease, box-shadow 140ms ease;',
    '}',
    '.ah-seg button:hover { color: var(--ah-ink); }',
    '.ah-seg button[data-active="1"] { background: linear-gradient(135deg, var(--ah-accent), var(--ah-accent-2)); color: var(--ah-accent-ink); font-weight: 600; box-shadow: 0 1px 4px rgba(37, 99, 235, 0.3); }',
    '.ah-slider-row { margin-bottom: 9px; }',
    '.ah-slider-head { display: flex; justify-content: space-between; align-items: center; font-size: 11.5px; font-weight: 500; margin-bottom: 3px; }',
    '.ah-val-pill { padding: 1px 7px; border-radius: 9999px; font-size: 11px; font-weight: 600; font-family: var(--ah-mono); font-variant-numeric: tabular-nums; background: var(--ah-accent-soft); color: var(--ah-accent); }',
    '.ah-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; margin-top: 11px; }',
    '.ah-btn {',
    '  border: 1px solid var(--ah-border); background: var(--ah-surface); color: var(--ah-ink);',
    '  border-radius: 8px; padding: 7px 9px; font-size: 11.5px; font-weight: 500; cursor: pointer;',
    '  font-family: inherit; text-align: center;',
    '  transition: background 140ms ease, border-color 140ms ease, transform 140ms ease, box-shadow 140ms ease;',
    '}',
    '.ah-btn:hover { background: var(--ah-pill-hover); border-color: var(--ah-border-strong); transform: translateY(-0.5px); }',
    '.ah-btn:active { transform: translateY(0); }',
    '.ah-btn.is-primary { background: linear-gradient(135deg, var(--ah-accent), var(--ah-accent-2)); border-color: transparent; color: var(--ah-accent-ink); font-weight: 600; box-shadow: 0 2px 8px rgba(37, 99, 235, 0.28); }',
    '.ah-btn.is-primary:hover { filter: brightness(1.06); box-shadow: 0 4px 12px rgba(37, 99, 235, 0.36); }',
    '.ah-btn:disabled { opacity: 0.55; cursor: not-allowed; transform: none; }',
    '.ah-toast { margin-top: 8px; font-size: 11px; font-weight: 500; color: var(--ah-good); min-height: 15px; word-break: break-word; }',
  ].join('\n');

  var BANNER_CSS = [
    THEME_VARS_CSS,
    ':host { display: block; width: 100%; margin-bottom: 7px; z-index: 2147483645; }',
    '.ah-banner {',
    '  position: relative; overflow: hidden;',
    '  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;',
    '  padding: 8px 12px 8px 15px; border-radius: 11px;',
    '  border: 1px solid rgba(217, 119, 6, 0.45);',
    '  background: var(--ah-bg); backdrop-filter: blur(16px);',
    '  box-shadow: var(--ah-shadow), var(--ah-inner-glow); font-size: 12px;',
    '}',
    '.ah-banner::before {',
    '  content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 3.5px;',
    '  background: linear-gradient(180deg, var(--ah-warn), #f59e0b);',
    '}',
    '.ah-banner[data-tone="danger"] { border-color: rgba(220, 38, 38, 0.55); }',
    '.ah-banner[data-tone="danger"]::before { background: linear-gradient(180deg, var(--ah-danger), #fb7185); }',
    '.ah-banner-msg { display: flex; align-items: center; gap: 6px; font-weight: 600; letter-spacing: -0.01em; font-variant-numeric: tabular-nums; }',
    '.ah-banner-btns { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; }',
    '.ah-b-btn {',
    '  border: 1px solid var(--ah-border); background: var(--ah-surface); color: var(--ah-ink);',
    '  border-radius: 7px; padding: 4px 10px; font-size: 11.5px; font-weight: 500; cursor: pointer; font-family: inherit;',
    '  transition: background 140ms ease, border-color 140ms ease, transform 140ms ease;',
    '}',
    '.ah-b-btn:hover { background: var(--ah-pill-hover); border-color: var(--ah-border-strong); transform: translateY(-0.5px); }',
    '.ah-b-btn.is-primary { background: linear-gradient(135deg, var(--ah-accent), var(--ah-accent-2)); border-color: transparent; color: var(--ah-accent-ink); font-weight: 600; box-shadow: 0 2px 8px rgba(37, 99, 235, 0.28); }',
    '.ah-b-btn.is-primary:hover { filter: brightness(1.06); }',
  ].join('\n');

  var SETTINGS_LIGHT_CSS = [
    '#ag-handoff-settings-nav-divider {',
    '  margin: 8px 16px 6px 16px;',
    '  border-top: 1px solid rgba(0, 0, 0, 0.06);',
    '  height: 0;',
    '}',
    '.dark #ag-handoff-settings-nav-divider,',
    '.theme-dark #ag-handoff-settings-nav-divider,',
    '.dark-theme #ag-handoff-settings-nav-divider,',
    '.vscode-dark #ag-handoff-settings-nav-divider,',
    '[data-ag-theme-mode="dark"] #ag-handoff-settings-nav-divider,',
    '[data-theme="dark"] #ag-handoff-settings-nav-divider {',
    '  border-top-color: rgba(255, 255, 255, 0.07);',
    '}',
    '#ag-settings-nav-wrap + #ag-handoff-settings-nav-divider,',
    '#ag-settings-nav-divider + #ag-handoff-settings-nav-divider {',
    '  display: none !important;',
    '}',
    '#ag-handoff-settings-nav-wrap {',
    '  margin: 0 8px;',
    '}',
    '#ag-handoff-settings-nav-btn {',
    '  display: flex;',
    '  align-items: center;',
    '  justify-content: space-between;',
    '  gap: 8px;',
    '  width: 100%;',
    '  padding: 5px 8px;',
    '  border: none;',
    '  border-radius: 8px;',
    '  font-size: 14px;',
    '  line-height: 20px;',
    '  cursor: pointer;',
    '  background-color: transparent;',
    '  color: inherit;',
    '  font-family: inherit;',
    '  text-align: left;',
    '  transition: background-color 140ms ease;',
    '}',
    '#ag-handoff-settings-nav-btn:hover {',
    '  background-color: rgba(0, 0, 0, 0.05);',
    '}',
    '.dark #ag-handoff-settings-nav-btn:hover,',
    '.theme-dark #ag-handoff-settings-nav-btn:hover,',
    '.dark-theme #ag-handoff-settings-nav-btn:hover,',
    '.vscode-dark #ag-handoff-settings-nav-btn:hover,',
    '[data-ag-theme-mode="dark"] #ag-handoff-settings-nav-btn:hover,',
    '[data-theme="dark"] #ag-handoff-settings-nav-btn:hover {',
    '  background-color: rgba(255, 255, 255, 0.06);',
    '}',
    '[data-ag-handoff-settings-open="1"] #ag-handoff-settings-nav-btn {',
    '  background-color: rgba(0, 0, 0, 0.08);',
    '  font-weight: 500;',
    '}',
    '.dark [data-ag-handoff-settings-open="1"] #ag-handoff-settings-nav-btn,',
    '.theme-dark [data-ag-handoff-settings-open="1"] #ag-handoff-settings-nav-btn,',
    '.dark-theme [data-ag-handoff-settings-open="1"] #ag-handoff-settings-nav-btn,',
    '.vscode-dark [data-ag-handoff-settings-open="1"] #ag-handoff-settings-nav-btn,',
    '[data-ag-theme-mode="dark"] [data-ag-handoff-settings-open="1"] #ag-handoff-settings-nav-btn,',
    '[data-theme="dark"] [data-ag-handoff-settings-open="1"] #ag-handoff-settings-nav-btn {',
    '  background-color: rgba(255, 255, 255, 0.11);',
    '}',
    '[data-ag-handoff-settings-open="1"] [data-testid="settings-sidebar"] button:not(#ag-handoff-settings-nav-btn):not(:hover) {',
    '  background-color: transparent !important;',
    '  font-weight: 400 !important;',
    '}',
    '#ag-handoff-settings-nav-btn .ag-handoff-nav-left {',
    '  display: inline-flex;',
    '  align-items: center;',
    '  gap: 8px;',
    '  min-width: 0;',
    '}',
    '#ag-handoff-settings-nav-btn .ag-handoff-nav-icon {',
    '  width: 16px;',
    '  height: 16px;',
    '  flex-shrink: 0;',
    '  opacity: 0.88;',
    '}',
    '#ag-handoff-settings-nav-btn .ag-handoff-nav-tag {',
    '  font-size: 10.5px;',
    '  line-height: 16px;',
    '  opacity: 0.65;',
    '  font-weight: 500;',
    '  flex-shrink: 0;',
    '}',
    '[data-ag-handoff-settings-open="1"] [data-ag-handoff-right-pane="1"] > :not(#ag-auto-handoff-settings-pane):not(button):not([data-testid*="close"]) {',
    '  display: none !important;',
    '}',
    '#ag-auto-handoff-settings-pane {',
    '  display: none;',
    '  width: 100%;',
    '  height: 100%;',
    '  overflow-y: auto;',
    '}',
    '[data-ag-handoff-settings-open="1"] #ag-auto-handoff-settings-pane {',
    '  display: block !important;',
    '}',
  ].join('\n');

  var SETTINGS_PANE_CSS = [
    THEME_VARS_CSS,
    ':host { display: block; width: 100%; height: 100%; overflow-y: auto; font-size: 13px; }',
    '.ah-sp-wrap { max-width: 720px; padding: 26px 34px 44px 34px; }',
    '.ah-sp-hdr {',
    '  display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap;',
    '  margin-bottom: 20px; padding-bottom: 16px; border-bottom: 1px solid var(--ah-border);',
    '}',
    '.ah-sp-title-group { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }',
    '.ah-sp-brand {',
    '  width: 34px; height: 34px; border-radius: 10px; flex-shrink: 0;',
    '  display: inline-flex; align-items: center; justify-content: center;',
    '  background: linear-gradient(135deg, rgba(37, 99, 235, 0.14), rgba(5, 150, 105, 0.14));',
    '  border: 1px solid var(--ah-border-strong); color: var(--ah-accent);',
    '  box-shadow: var(--ah-card-shadow);',
    '}',
    '.ah-sp-title-stack { display: flex; flex-direction: column; gap: 2px; }',
    '.ah-sp-title-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }',
    '.ah-sp-title { margin: 0; font-size: 19px; font-weight: 700; letter-spacing: -0.02em; color: var(--ah-ink); }',
    '.ah-sp-sub { font-size: 11.5px; color: var(--ah-muted); }',
    '.ah-sp-ver {',
    '  padding: 2px 8px; border-radius: 9999px; font-size: 10.5px; font-weight: 600;',
    '  font-family: var(--ah-mono); background: var(--ah-surface);',
    '  border: 1px solid var(--ah-border); color: var(--ah-muted);',
    '}',
    '.ah-sp-save-state {',
    '  display: inline-flex; align-items: center; gap: 5px;',
    '  padding: 2px 9px; border-radius: 9999px; font-size: 11px; font-weight: 600;',
    '  background: var(--ah-good-soft); color: var(--ah-good); transition: background 180ms ease, color 180ms ease;',
    '}',
    '.ah-sp-save-state::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }',
    '.ah-sp-save-state[data-tone="warn"] { background: var(--ah-warn-soft); color: var(--ah-warn); }',
    '.ah-sp-save-state[data-tone="danger"] { background: var(--ah-danger-soft); color: var(--ah-danger); }',
    '.ah-sp-hdr-actions { display: inline-flex; align-items: center; gap: 8px; }',
    '.ah-sp-card {',
    '  background: var(--ah-surface); border: 1px solid var(--ah-border); border-radius: 14px;',
    '  padding: 18px 20px; margin-bottom: 14px; box-shadow: var(--ah-card-shadow);',
    '}',
    ':host([data-theme="dark"]) .ah-sp-card { background: rgba(255, 255, 255, 0.028); }',
    '.ah-sp-card-hdr { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 13px; }',
    '.ah-sp-card-title { margin: 0 0 12px; font-size: 14px; font-weight: 650; letter-spacing: -0.01em; color: var(--ah-ink); }',
    '.ah-sp-card-hdr .ah-sp-card-title { margin: 0; }',
    '.ah-sp-badge {',
    '  display: inline-flex; align-items: center; gap: 5px;',
    '  padding: 3px 9px; border-radius: 9999px; font-size: 11px; font-weight: 600;',
    '  background: var(--ah-pill-bg); border: 1px solid var(--ah-border); color: var(--ah-muted);',
    '  white-space: nowrap;',
    '}',
    '.ah-sp-badge::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }',
    '.ah-sp-badge[data-tone="good"] { background: var(--ah-good-soft); border-color: transparent; color: var(--ah-good); }',
    '.ah-sp-badge[data-tone="warn"] { background: var(--ah-warn-soft); border-color: transparent; color: var(--ah-warn); }',
    '.ah-sp-badge[data-tone="danger"] { background: var(--ah-danger-soft); border-color: transparent; color: var(--ah-danger); }',
    '.ah-kpi-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-bottom: 13px; }',
    '@media (max-width: 560px) { .ah-kpi-grid { grid-template-columns: 1fr; } }',
    '.ah-kpi-tile {',
    '  background: var(--ah-surface-elevated); border: 1px solid var(--ah-border);',
    '  border-radius: 11px; padding: 11px 12px; display: flex; flex-direction: column; gap: 4px; min-width: 0;',
    '}',
    '.ah-kpi-label { font-size: 11px; font-weight: 500; color: var(--ah-muted); }',
    '.ah-kpi-val { font-size: 18px; font-weight: 700; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; color: var(--ah-ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
    '.ah-kpi-val.is-mono { font-size: 13px; font-family: var(--ah-mono); font-weight: 600; line-height: 1.5; padding-top: 2px; }',
    '.ah-kpi-sub { font-size: 11px; color: var(--ah-muted); font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
    '.ah-muted { color: var(--ah-muted); }',
    '.ah-bar-track { position: relative; width: 100%; height: 8px; border-radius: 9999px; background: var(--ah-track); overflow: hidden; margin: 4px 0 6px; }',
    '.ah-bar-fill { height: 100%; border-radius: 9999px; background: linear-gradient(90deg, #059669, #34d399); transition: width 260ms cubic-bezier(0.2, 0.8, 0.2, 1), background 200ms ease; }',
    '.ah-bar-fill[data-tone="warn"] { background: linear-gradient(90deg, #d97706, #fbbf24); }',
    '.ah-bar-fill[data-tone="danger"] { background: linear-gradient(90deg, #dc2626, #f87171); }',
    '.ah-bar-tick { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--ah-ink); opacity: 0.3; pointer-events: none; }',
    '.ah-bar-legend { display: flex; justify-content: space-between; align-items: center; font-size: 11px; color: var(--ah-muted); font-variant-numeric: tabular-nums; margin-bottom: 4px; }',
    '.ah-sp-row { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 11px 0; border-bottom: 1px solid var(--ah-border); font-size: 13px; }',
    '.ah-sp-row:last-child { border-bottom: none; padding-bottom: 0; }',
    '.ah-sp-row-col { padding: 11px 0; border-bottom: 1px solid var(--ah-border); font-size: 13px; }',
    '.ah-sp-row-col:last-child { border-bottom: none; padding-bottom: 0; }',
    '.ah-sp-row-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }',
    '.ah-sp-row-label { font-size: 13px; font-weight: 550; color: var(--ah-ink); }',
    '.ah-sp-row-desc { font-size: 11.5px; color: var(--ah-muted); line-height: 1.4; }',
    '.ah-slider-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; font-size: 13px; margin-bottom: 5px; }',
    '.ah-val-pill { padding: 2px 9px; border-radius: 9999px; font-size: 11.5px; font-weight: 600; font-family: var(--ah-mono); font-variant-numeric: tabular-nums; background: var(--ah-accent-soft); color: var(--ah-accent); flex-shrink: 0; }',
    '.ah-sp-num { width: 76px; padding: 5px 10px; border-radius: 8px; border: 1px solid var(--ah-border-strong); background: var(--ah-bg-solid); color: var(--ah-ink); font-size: 12.5px; font-family: var(--ah-mono); font-variant-numeric: tabular-nums; text-align: right; outline: none; transition: border-color 140ms ease, box-shadow 140ms ease; }',
    '.ah-sp-num:focus { border-color: var(--ah-accent); box-shadow: 0 0 0 3px var(--ah-accent-ring); }',
    '.ah-seg { display: inline-flex; padding: 2px; gap: 2px; background: var(--ah-bg-solid); border: 1px solid var(--ah-border); border-radius: 9px; flex-shrink: 0; }',
    '.ah-seg button { border: none; background: transparent; color: var(--ah-muted); font-size: 12px; font-weight: 500; padding: 5px 11px; border-radius: 7px; cursor: pointer; font-family: inherit; transition: background 140ms ease, color 140ms ease, box-shadow 140ms ease; }',
    '.ah-seg button:hover { color: var(--ah-ink); }',
    '.ah-seg button[data-active="1"] { background: linear-gradient(135deg, var(--ah-accent), var(--ah-accent-2)); color: var(--ah-accent-ink); font-weight: 600; box-shadow: 0 1px 4px rgba(37, 99, 235, 0.3); }',
    '.ah-sp-btn { border: 1px solid var(--ah-border); background: var(--ah-surface-elevated); color: var(--ah-ink); border-radius: 9px; padding: 7px 13px; font-size: 12px; font-weight: 550; cursor: pointer; font-family: inherit; transition: background 140ms ease, border-color 140ms ease, transform 140ms ease, box-shadow 140ms ease; }',
    '.ah-sp-btn:hover { background: var(--ah-pill-hover); border-color: var(--ah-border-strong); transform: translateY(-0.5px); }',
    '.ah-sp-btn:active { transform: translateY(0); }',
    '.ah-sp-btn.is-primary { background: linear-gradient(135deg, var(--ah-accent), var(--ah-accent-2)); border-color: transparent; color: var(--ah-accent-ink); font-weight: 600; box-shadow: 0 2px 10px rgba(37, 99, 235, 0.28); }',
    '.ah-sp-btn.is-primary:hover { filter: brightness(1.06); box-shadow: 0 4px 14px rgba(37, 99, 235, 0.36); }',
    '.ah-sp-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }',
    '.ah-doc-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 10px 0; border-bottom: 1px solid var(--ah-border); }',
    '.ah-doc-row:last-child { border-bottom: none; padding-bottom: 0; }',
    '.ah-doc-left { display: flex; align-items: flex-start; gap: 10px; min-width: 0; flex: 1; }',
    '.ah-doc-dot { width: 8px; height: 8px; border-radius: 50%; margin-top: 5px; flex-shrink: 0; background: var(--ah-good); box-shadow: 0 0 0 3px var(--ah-good-soft); }',
    '.ah-doc-dot[data-ok="0"] { background: var(--ah-warn); box-shadow: 0 0 0 3px var(--ah-warn-soft); }',
    '.ah-doc-text { display: flex; flex-direction: column; min-width: 0; gap: 2px; }',
    '.ah-doc-name { font-size: 12.5px; font-weight: 600; color: var(--ah-ink); }',
    '.ah-doc-detail { font-size: 11.5px; color: var(--ah-muted); word-break: break-word; }',
    '.ah-doc-badge { font-size: 11px; font-weight: 600; padding: 2px 9px; border-radius: 9999px; flex-shrink: 0; background: var(--ah-good-soft); color: var(--ah-good); }',
    '.ah-doc-badge[data-ok="0"] { background: var(--ah-warn-soft); color: var(--ah-warn); }',
    '.ah-hist-item { padding: 10px 0; border-bottom: 1px solid var(--ah-border); font-size: 12px; display: flex; flex-direction: column; gap: 5px; }',
    '.ah-hist-item:last-child { border-bottom: none; padding-bottom: 0; }',
    '.ah-hist-top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }',
    '.ah-hist-num { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 9999px; font-family: var(--ah-mono); font-size: 11px; font-weight: 700; background: var(--ah-good-soft); color: var(--ah-good); }',
    '.ah-hist-chip { display: inline-flex; align-items: center; padding: 2px 9px; border-radius: 7px; font-family: var(--ah-mono); font-size: 11.5px; font-weight: 600; background: var(--ah-surface-elevated); border: 1px solid var(--ah-border); color: var(--ah-ink); }',
    '.ah-hist-depth { padding: 2px 7px; border-radius: 9999px; font-size: 10.5px; font-weight: 600; background: var(--ah-accent-soft); color: var(--ah-accent); }',
    '.ah-hist-title { font-size: 12px; font-weight: 550; color: var(--ah-ink); word-break: break-word; }',
    '.ah-hist-path { font-size: 11px; font-family: var(--ah-mono); color: var(--ah-muted); word-break: break-all; }',
    '.ah-about-lead { font-size: 12.5px; color: var(--ah-ink); margin: 0 0 10px; line-height: 1.55; }',
    '.ah-credit-chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 12px; }',
    '.ah-credit-chip { padding: 2px 8px; border-radius: 6px; font-family: var(--ah-mono); font-size: 10.5px; background: var(--ah-surface-elevated); border: 1px solid var(--ah-border); color: var(--ah-muted); }',
    '.ah-credit-chip.is-highlight { background: var(--ah-accent-soft); border-color: transparent; color: var(--ah-accent); font-weight: 600; font-family: inherit; }',
    '.ah-disclaimer-box { padding: 10px 12px; border-radius: 10px; background: var(--ah-surface-elevated); border: 1px solid var(--ah-border); font-size: 11.5px; color: var(--ah-muted); line-height: 1.55; }',
  ].join('\n');

  function buildBrandMarkSvg(doc, size) {
    var px = String(size || 15);
    if (typeof doc.createElementNS !== 'function') {
      return createEl(doc, 'span', '', '↻');
    }
    var ns = 'http://www.w3.org/2000/svg';
    var svg = doc.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', px);
    svg.setAttribute('height', px);
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.1');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    var paths = [
      'M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8',
      'M3 3v5h5',
      'M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16',
      'M16 16h5v5',
    ];
    for (var i = 0; i < paths.length; i++) {
      var p = doc.createElementNS(ns, 'path');
      p.setAttribute('d', paths[i]);
      svg.appendChild(p);
    }
    return svg;
  }

  function createToggleSwitch(doc, ariaLabel, onChange) {
    var wrap = createEl(doc, 'label', 'ah-switch');
    var chk = doc.createElement('input');
    chk.type = 'checkbox';
    chk.className = 'ah-switch-input';
    if (ariaLabel) chk.setAttribute('aria-label', ariaLabel);
    var track = createEl(doc, 'span', 'ah-switch-track');
    var thumb = createEl(doc, 'span', 'ah-switch-thumb');
    track.appendChild(thumb);
    chk.addEventListener('change', function () {
      onChange(Boolean(chk.checked));
    });
    wrap.appendChild(chk);
    wrap.appendChild(track);
    return { el: wrap, chk: chk };
  }

  function resolveSnapshotModelName(snap) {
    if (!snap || typeof snap !== 'object') return '';
    var candidate = snap.modelDisplayName || snap.model || '';
    return typeof candidate === 'string' ? candidate.trim() : '';
  }

  function resolvePositiveInt(value) {
    var n = Number(value || 0);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }

  function closestByClassOrAttr(el, className, attrName, attrValue) {
    var cur = el;
    while (cur) {
      if (className && hasAnyClass(cur, [className])) return cur;
      if (attrName && cur.getAttribute && cur.getAttribute(attrName) === attrValue) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  function findSettingsContext(doc) {
    if (!doc || !doc.querySelector) return null;
    var sidebar = doc.querySelector('[data-testid="settings-sidebar"]');
    if (!sidebar) return null;
    var dlg =
      (sidebar.closest && (sidebar.closest('.settings-modal-container') || sidebar.closest('[role="dialog"]'))) ||
      closestByClassOrAttr(sidebar, 'settings-modal-container', 'role', 'dialog') ||
      doc.querySelector('.settings-modal-container') ||
      doc.querySelector('[role="dialog"]');
    if (!dlg) return null;

    var listRoot = sidebar.firstElementChild || (sidebar.children && sidebar.children[0]) || null;
    var firstNavGroup = null;
    if (listRoot && listRoot.children) {
      var listKids = Array.prototype.slice.call(listRoot.children);
      for (var i = 0; i < listKids.length; i++) {
        var child = listKids[i];
        if (child && child.querySelector && child.querySelector('[data-testid^="settings-nav-item-"]')) {
          firstNavGroup = child;
          break;
        }
      }
      if (!firstNavGroup) {
        firstNavGroup = listRoot.children[1] || listRoot.children[0] || null;
      }
    }
    var splitRow =
      (sidebar.closest && sidebar.closest('.relative.flex.w-full.h-full')) ||
      (dlg.querySelector && dlg.querySelector('.relative.flex.w-full.h-full'));
    var rightPane = splitRow && splitRow.children && splitRow.children[1];
    if (!firstNavGroup || !rightPane) return null;

    return {
      sidebar: sidebar,
      dlg: dlg,
      listRoot: listRoot,
      firstNavGroup: firstNavGroup,
      splitRow: splitRow,
      rightPane: rightPane,
    };
  }

  function buildSettingsNavIcon(doc) {
    if (typeof doc.createElementNS !== 'function') {
      return createEl(doc, 'span', 'ag-handoff-nav-icon', '↻');
    }
    var ns = 'http://www.w3.org/2000/svg';
    var svg = doc.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'ag-handoff-nav-icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    var paths = [
      'M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8',
      'M3 3v5h5',
      'M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16',
      'M16 16h5v5',
    ];
    for (var i = 0; i < paths.length; i++) {
      var p = doc.createElementNS(ns, 'path');
      p.setAttribute('d', paths[i]);
      svg.appendChild(p);
    }
    return svg;
  }

  function summarizeCdpSync(lastSync) {
    if (!lastSync || typeof lastSync !== 'object') {
      return { ok: false, detail: '尚未完成首次聊天栏胶囊注入同步（守护进程每 5 秒自动检测）' };
    }
    var errors = Array.isArray(lastSync.errors) ? lastSync.errors : [];
    if (lastSync.ok) {
      var mounted = Number(lastSync.mountedCount !== undefined ? lastSync.mountedCount : (lastSync.targets || 0));
      var total = Number(lastSync.targets !== undefined ? lastSync.targets : mounted);
      var injected = Number(lastSync.injectedCount || 0);
      var portSuffix = lastSync.port ? ' · 端口 ' + lastSync.port : '';
      var extra = injected > 0 ? '（本次新注入 ' + injected + '）' : '';
      return { ok: true, detail: '已挂载 ' + mounted + '/' + total + ' 个 Antigravity 窗口胶囊' + extra + portSuffix };
    }
    var errLines = [];
    if (lastSync.error) errLines.push(String(lastSync.error));
    for (var i = 0; i < errors.length; i++) {
      var item = errors[i];
      if (!item) continue;
      var prefix = item.targetUrl ? '[' + item.targetUrl + '] ' : '';
      errLines.push(prefix + (item.error || '注入失败'));
    }
    var reasonText = '等待 CDP 调试通道就绪';
    if (lastSync.reason === 'no_devtools_active_port') {
      reasonText = '未检测到 DevToolsActivePort（未开启 CDP 调试参数）';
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

  function getPhaseLabel(decision, config) {
    if (!config || config.enabled === false) return { text: '已关闭', tone: 'muted' };
    if (!decision) return { text: '待命中', tone: 'good' };
    if (decision.simulationActive) return { text: '演练倒计时 ' + decision.countdownLeftSec + 's', tone: 'danger' };
    switch (decision.phase) {
      case 'subagent_blocked': return { text: '子代理已隔离', tone: 'muted' };
      case 'cooldown_or_locked': return { text: '本轮已锁/冷却', tone: 'muted' };
      case 'floor_guard': return { text: '新窗净空保护', tone: 'good' };
      case 'chain_limit': return { text: '连续熔断暂停', tone: 'warn' };
      case 'waiting_idle': return { text: '待本轮收尾后续接', tone: 'warn' };
      case 'typing_paused': return { text: '输入暂停倒计时', tone: 'warn' };
      case 'countdown': return { text: '倒计时 ' + decision.countdownLeftSec + 's', tone: 'danger' };
      case 'notify_only': return { text: '已达阈值(仅提醒)', tone: 'warn' };
      case 'ready_to_handoff': return { text: '正在交接...', tone: 'danger' };
      case 'warn': return { text: '预警水位', tone: 'warn' };
      default: return { text: '安全监控中', tone: 'good' };
    }
  }

  function mountAutoHandoffWidget(boot) {
    if (!boot || typeof boot !== 'object') {
      return { ok: false, error: 'missing_boot' };
    }
    var doc = boot.document || globalScope.document;
    var loc = boot.location || globalScope.location;
    if (!doc || !doc.createElement) {
      return { ok: false, error: 'no_document' };
    }

    if (globalScope.__AG_AUTO_HANDOFF_WIDGET__ && typeof globalScope.__AG_AUTO_HANDOFF_WIDGET__.destroy === 'function') {
      try {
        globalScope.__AG_AUTO_HANDOFF_WIDGET__.destroy();
      } catch (_) {}
    }

    var bridgeUrl = String(boot.bridgeUrl || '').replace(/\/+$/, '');
    var apiToken = String(boot.apiToken || '');
    var consoleUrl = String(boot.consoleUrl || '');
    var version = String(boot.version || WIDGET_VERSION);
    var configSig = String(boot.configSig || '');
    var fetchFn = boot.fetchFn || (typeof globalScope.fetch === 'function' ? globalScope.fetch.bind(globalScope) : null);

    var state = {
      destroyed: false,
      popoverOpen: false,
      settingsTabOpen: Boolean(globalScope.__ag_handoff_settings_tab_open),
      lastStatus: null,
      doctorData: null,
      doctorLoading: false,
      settingsSaveText: '已保存',
      settingsSaveTone: 'good',
      lastNavigatedCid: '',
      typingActive: false,
      typingTimer: null,
      pollTimer: null,
      observer: null,
      resizeObserver: null,
      observedResizeRow: null,
      mountedFooterRow: null,
      lastFooterWidth: 0,
      mountScheduled: false,
      mountRafId: null,
      mountUsesRaf: false,
      lazyCheckTimer: null,
      observedInputBox: null,
      observedSettingsSidebar: null,
      observedSettingsDlg: null,
      observedSettingsRightPane: null,
      toastText: '',
      toastIsError: false,
      busyAction: false,
    };

    var pillHost = null;
    var pillShadow = null;
    var pillBtnEl = null;
    var pillDotEl = null;
    var pillLabelEl = null;

    var popoverHost = null;
    var popoverShadow = null;
    var popRefs = null;

    var bannerHost = null;
    var bannerShadow = null;
    var bannerRefs = null;

    var settingsStyleEl = null;
    var settingsNavDivider = null;
    var settingsNavWrap = null;
    var settingsNavBtn = null;
    var settingsPaneHost = null;
    var settingsPaneShadow = null;
    var settingsRefs = null;

    function apiRequest(method, pathAndQuery, bodyObj) {
      if (!fetchFn || !bridgeUrl) return Promise.resolve({ ok: false, error: 'fetch_unavailable' });
      var headers = { 'X-Handoff-Token': apiToken };
      var opts = { method: method, headers: headers, mode: 'cors' };
      if (bodyObj !== undefined) {
        headers['Content-Type'] = 'application/json';
        opts.body = JSON.stringify(bodyObj);
      }
      return fetchFn(bridgeUrl + pathAndQuery, opts)
        .then(function (res) {
          return res.json().catch(function () { return { ok: false, status: res.status }; });
        })
        .catch(function (err) {
          return { ok: false, error: err && err.message ? err.message : String(err) };
        });
    }

    function setSettingsSaveStatus(text, tone) {
      state.settingsSaveText = text || '已保存';
      state.settingsSaveTone = tone || 'good';
      if (settingsRefs && settingsRefs.saveStateEl) {
        settingsRefs.saveStateEl.textContent = state.settingsSaveText;
        settingsRefs.saveStateEl.setAttribute('data-tone', state.settingsSaveTone);
      }
    }

    function setToast(msg, isError) {
      state.toastText = msg || '';
      state.toastIsError = Boolean(isError);
      if (popRefs && popRefs.toastEl) {
        popRefs.toastEl.textContent = state.toastText;
        popRefs.toastEl.style.color = state.toastIsError ? 'var(--ah-danger)' : 'var(--ah-good)';
      }
      if (msg) {
        setSettingsSaveStatus(msg, isError ? 'danger' : 'good');
      }
    }

    function maybeNavigateToNewConversation(newCid, switchBehavior, projectId) {
      if (!newCid || !STRICT_UUID_RE.test(newCid)) return;
      if (switchBehavior !== 'navigate') return;
      if (state.lastNavigatedCid === newCid) return;
      if (isWorkbenchLocation(loc)) return;
      var proto = String((loc && loc.protocol) || '').toLowerCase();
      if (proto && proto !== 'http:' && proto !== 'https:') return;
      if (loc && String(loc.pathname || '').indexOf(newCid) !== -1) return;
      state.lastNavigatedCid = newCid;
      var targetPath = '/c/' + encodeURIComponent(newCid) + (projectId ? '?project=' + encodeURIComponent(projectId) : '');
      try {
        if (globalScope.history && typeof globalScope.history.pushState === 'function') {
          globalScope.history.pushState({}, '', targetPath);
          if (typeof globalScope.PopStateEvent === 'function' && typeof globalScope.dispatchEvent === 'function') {
            globalScope.dispatchEvent(new globalScope.PopStateEvent('popstate'));
          }
        }
        globalScope.setTimeout(function () {
          try {
            if (!state.destroyed && loc && String(loc.pathname || '').indexOf(newCid) === -1 && typeof loc.assign === 'function') {
              loc.assign(targetPath);
            }
          } catch (_) {}
        }, 450);
      } catch (_) {}
    }

    function positionPopover() {
      if (!popoverHost || !pillHost) return;
      var rect = pillHost.getBoundingClientRect ? pillHost.getBoundingClientRect() : { top: 200, left: 200, width: 80 };
      var vw = globalScope.innerWidth || 1280;
      var vh = globalScope.innerHeight || 800;
      var popW = 356;
      var left = Math.max(12, Math.min(Math.round(rect.left + rect.width / 2 - popW / 2), vw - popW - 12));
      var bottom = Math.max(12, Math.round(vh - rect.top + 8));
      popoverHost.style.left = left + 'px';
      popoverHost.style.bottom = bottom + 'px';
      popoverHost.style.top = 'auto';
    }

    function observeFooterResize(footerRow) {
      if (!footerRow || typeof globalScope.ResizeObserver !== 'function') return;
      if (state.observedResizeRow === footerRow) return;
      if (state.resizeObserver) {
        try { state.resizeObserver.disconnect(); } catch (_) {}
      }
      state.observedResizeRow = footerRow;
      try {
        state.resizeObserver = new globalScope.ResizeObserver(function (entries) {
          if (state.destroyed) return;
          var w = 0;
          if (entries && entries.length > 0 && entries[0] && entries[0].contentRect) {
            w = Number(entries[0].contentRect.width || 0);
          } else if (footerRow.getBoundingClientRect) {
            w = Number((footerRow.getBoundingClientRect() || {}).width || 0);
          }
          if (w > 0 && Math.abs(w - state.lastFooterWidth) >= 8) {
            state.lastFooterWidth = w;
            renderStatus();
          }
        });
        state.resizeObserver.observe(footerRow);
      } catch (_) {
        state.resizeObserver = null;
      }
    }

    function ensurePillMounted() {
      var inputBox = findInputBox(doc);
      var ctx = findInputToolbarContext(inputBox, doc);
      if (!ctx || !ctx.leftGroup) return null;

      if (!pillHost) {
        pillHost = doc.createElement('div');
        pillHost.id = PILL_ID;
        pillHost.setAttribute('data-ag-handoff-pill', '1');
        pillShadow = pillHost.attachShadow({ mode: 'open' });
        var styleEl = createEl(doc, 'style', '', PILL_CSS);
        pillBtnEl = createEl(doc, 'button', 'ah-pill-btn');
        pillBtnEl.type = 'button';
        pillBtnEl.setAttribute('aria-label', '自动续接助手控制面板');
        pillDotEl = createEl(doc, 'span', 'ah-dot');
        pillLabelEl = createEl(doc, 'span', 'ah-label', '续接 85%');
        pillBtnEl.appendChild(pillDotEl);
        pillBtnEl.appendChild(pillLabelEl);
        pillBtnEl.addEventListener('click', function (e) {
          e.stopPropagation();
          togglePopover();
        });
        pillShadow.appendChild(styleEl);
        pillShadow.appendChild(pillBtnEl);
      }

      var dark = detectDarkTheme(doc);
      pillHost.setAttribute('data-theme', dark ? 'dark' : 'light');

      var livePill = doc.getElementById(LIVE_METRICS_PILL_ID);
      if (livePill && livePill.parentElement === ctx.leftGroup) {
        if (pillHost.parentElement !== ctx.leftGroup || livePill.nextElementSibling !== pillHost) {
          ctx.leftGroup.insertBefore(pillHost, livePill.nextSibling);
        }
      } else if (pillHost.parentElement !== ctx.leftGroup) {
        ctx.leftGroup.appendChild(pillHost);
      }

      state.mountedFooterRow = ctx.row || ctx.leftGroup;
      if (state.mountedFooterRow && typeof state.mountedFooterRow.getBoundingClientRect === 'function') {
        try {
          var fr = state.mountedFooterRow.getBoundingClientRect();
          if (fr && Number(fr.width) > 0) state.lastFooterWidth = Number(fr.width);
        } catch (_) {}
      }
      observeFooterResize(state.mountedFooterRow);

      if (inputBox) {
        attachTypingListener(inputBox);
      }
      return pillHost;
    }

    function getActiveContextIds() {
      var anchor = state.mountedFooterRow || pillHost || state.observedInputBox || null;
      return extractContextIds(doc, loc, anchor);
    }

    function sendTyping(isTyping) {
      var ids = getActiveContextIds();
      if (!ids.cid) return;
      apiRequest('POST', '/api/action', {
        action: 'typing',
        cid: ids.cid,
        isTyping: Boolean(isTyping),
      });
    }

    function onInputActivity() {
      if (!state.typingActive) {
        state.typingActive = true;
        sendTyping(true);
      }
      if (state.typingTimer) globalScope.clearTimeout(state.typingTimer);
      state.typingTimer = globalScope.setTimeout(function () {
        state.typingTimer = null;
        if (state.typingActive && !state.destroyed) {
          state.typingActive = false;
          sendTyping(false);
        }
      }, 2500);
    }

    function attachTypingListener(inputBox) {
      if (state.observedInputBox === inputBox) return;
      if (state.observedInputBox) {
        try {
          state.observedInputBox.removeEventListener('input', onInputActivity, true);
          state.observedInputBox.removeEventListener('keydown', onInputActivity, true);
        } catch (_) {}
      }
      state.observedInputBox = inputBox;
      inputBox.addEventListener('input', onInputActivity, true);
      inputBox.addEventListener('keydown', onInputActivity, true);
    }

    function runAction(actionName, extra) {
      if (state.busyAction) return;
      state.busyAction = true;
      var ids = getActiveContextIds();
      var payload = Object.assign({ action: actionName, cid: ids.cid, projectId: ids.projectId }, extra || {});
      apiRequest('POST', '/api/action', payload).then(function (res) {
        state.busyAction = false;
        if (!res || !res.ok) {
          setToast((res && res.error) || '操作失败', true);
        } else {
          if (actionName === 'copyBrief') {
            setToast('交接单已生成并复制到剪贴板', false);
          } else if (actionName === 'simulate') {
            setToast('已启动模拟倒计时演练', false);
          } else if (actionName === 'triggerNow') {
            var cfg = state.lastStatus && state.lastStatus.config;
            var effectiveSwitch = (res && res.switchBehavior) || (cfg ? cfg.switchBehavior : 'navigate');
            if (isWorkbenchLocation(loc)) {
              setToast('已创建新窗口交接会话（请在会话列表切换）', false);
            } else {
              setToast('已创建新窗口交接会话', false);
              maybeNavigateToNewConversation(res.newConversationId, effectiveSwitch, ids.projectId);
            }
          } else if (actionName === 'cancel') {
            setToast('已取消本次倒计时', false);
          } else if (actionName === 'snooze') {
            setToast('已推迟 5 分钟', false);
          }
        }
        refreshStatus();
      });
    }

    function savePatch(patch) {
      setSettingsSaveStatus('保存中...', 'warn');
      apiRequest('POST', '/api/config', patch).then(function (res) {
        if (res && res.ok) {
          if (state.lastStatus && res.config) {
            state.lastStatus.config = res.config;
          }
          setToast('配置已保存', false);
          setSettingsSaveStatus('已保存', 'good');
          refreshStatus();
        } else {
          setToast((res && res.error) || '配置保存失败', true);
        }
      });
    }

    function ensurePopover() {
      if (popoverHost) return popoverHost;
      popoverHost = doc.createElement('div');
      popoverHost.id = POPOVER_ID;
      popoverShadow = popoverHost.attachShadow({ mode: 'open' });

      var styleEl = createEl(doc, 'style', '', POPOVER_CSS);
      var card = createEl(doc, 'div', 'ah-card');

      var hdr = createEl(doc, 'div', 'ah-hdr');
      var titleWrap = createEl(doc, 'div', 'ah-title-wrap');
      var brandMark = createEl(doc, 'span', 'ah-brand-mark');
      brandMark.appendChild(buildBrandMarkSvg(doc, 13));
      var titleText = createEl(doc, 'span', '', '自动续接助手');
      var statusBadge = createEl(doc, 'span', 'ah-badge', '待命');
      titleWrap.appendChild(brandMark);
      titleWrap.appendChild(titleText);
      titleWrap.appendChild(statusBadge);
      var closeBtn = createEl(doc, 'button', 'ah-close', '×');
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', '关闭面板');
      closeBtn.addEventListener('click', function () {
        closePopover();
      });
      hdr.appendChild(titleWrap);
      hdr.appendChild(closeBtn);
      card.appendChild(hdr);

      var metricsBox = createEl(doc, 'div', 'ah-metrics');
      var ctxRow = createEl(doc, 'div', 'ah-metric-row');
      ctxRow.appendChild(createEl(doc, 'span', 'ah-muted', '当前上下文'));
      var ctxVal = createEl(doc, 'span', 'ah-metric-val', '--');
      ctxRow.appendChild(ctxVal);
      var track = createEl(doc, 'div', 'ah-bar-track');
      var barFill = createEl(doc, 'div', 'ah-bar-fill');
      var warnTick = createEl(doc, 'div', 'ah-bar-tick');
      var handoffTick = createEl(doc, 'div', 'ah-bar-tick');
      track.appendChild(barFill);
      track.appendChild(warnTick);
      track.appendChild(handoffTick);
      var cacheRow = createEl(doc, 'div', 'ah-metric-row');
      cacheRow.appendChild(createEl(doc, 'span', 'ah-muted', '缓存命中率'));
      var cacheVal = createEl(doc, 'span', 'ah-metric-val', '--');
      cacheRow.appendChild(cacheVal);
      var chainRow = createEl(doc, 'div', 'ah-metric-row');
      chainRow.appendChild(createEl(doc, 'span', 'ah-muted', '接力状态'));
      var chainVal = createEl(doc, 'span', 'ah-metric-val', '--');
      chainRow.appendChild(chainVal);
      metricsBox.appendChild(ctxRow);
      metricsBox.appendChild(track);
      metricsBox.appendChild(cacheRow);
      metricsBox.appendChild(chainRow);
      card.appendChild(metricsBox);

      var enabledRow = createEl(doc, 'div', 'ah-ctrl-row');
      enabledRow.appendChild(createEl(doc, 'span', '', '启用自动续接'));
      var enabledSw = createToggleSwitch(doc, '启用自动续接', function (checked) {
        savePatch({ enabled: checked });
      });
      enabledRow.appendChild(enabledSw.el);
      card.appendChild(enabledRow);

      var modeRow = createEl(doc, 'div', 'ah-ctrl-row');
      modeRow.appendChild(createEl(doc, 'span', '', '触发模式'));
      var modeSeg = createEl(doc, 'div', 'ah-seg');
      var modeAutoBtn = createEl(doc, 'button', '', '自动开新窗');
      modeAutoBtn.type = 'button';
      var modeNotifyBtn = createEl(doc, 'button', '', '仅提醒');
      modeNotifyBtn.type = 'button';
      modeAutoBtn.addEventListener('click', function () { savePatch({ mode: 'auto' }); });
      modeNotifyBtn.addEventListener('click', function () { savePatch({ mode: 'notify' }); });
      modeSeg.appendChild(modeAutoBtn);
      modeSeg.appendChild(modeNotifyBtn);
      modeRow.appendChild(modeSeg);
      card.appendChild(modeRow);

      var warnWrap = createEl(doc, 'div', 'ah-slider-row');
      var warnHead = createEl(doc, 'div', 'ah-slider-head');
      warnHead.appendChild(createEl(doc, 'span', '', '预警阈值'));
      var warnVal = createEl(doc, 'span', 'ah-val-pill', '75%');
      warnHead.appendChild(warnVal);
      var warnInput = doc.createElement('input');
      warnInput.type = 'range';
      warnInput.className = 'ah-range';
      warnInput.min = '5';
      warnInput.max = '95';
      warnInput.addEventListener('input', function () {
        warnVal.textContent = warnInput.value + '%';
      });
      warnInput.addEventListener('change', function () {
        savePatch({ warnPercent: Number(warnInput.value) });
      });
      warnWrap.appendChild(warnHead);
      warnWrap.appendChild(warnInput);
      card.appendChild(warnWrap);

      var handoffWrap = createEl(doc, 'div', 'ah-slider-row');
      var handoffHead = createEl(doc, 'div', 'ah-slider-head');
      handoffHead.appendChild(createEl(doc, 'span', '', '交接阈值'));
      var handoffVal = createEl(doc, 'span', 'ah-val-pill', '85%');
      handoffHead.appendChild(handoffVal);
      var handoffInput = doc.createElement('input');
      handoffInput.type = 'range';
      handoffInput.className = 'ah-range';
      handoffInput.min = '10';
      handoffInput.max = '98';
      handoffInput.addEventListener('input', function () {
        handoffVal.textContent = handoffInput.value + '%';
      });
      handoffInput.addEventListener('change', function () {
        savePatch({ handoffPercent: Number(handoffInput.value) });
      });
      handoffWrap.appendChild(handoffHead);
      handoffWrap.appendChild(handoffInput);
      card.appendChild(handoffWrap);

      var switchRow = createEl(doc, 'div', 'ah-ctrl-row');
      switchRow.appendChild(createEl(doc, 'span', '', '切窗方式'));
      var switchSeg = createEl(doc, 'div', 'ah-seg');
      var swNavBtn = createEl(doc, 'button', '', '自动跳转');
      swNavBtn.type = 'button';
      var swBgBtn = createEl(doc, 'button', '', '后台静默');
      swBgBtn.type = 'button';
      swNavBtn.addEventListener('click', function () { savePatch({ switchBehavior: 'navigate' }); });
      swBgBtn.addEventListener('click', function () { savePatch({ switchBehavior: 'background' }); });
      switchSeg.appendChild(swNavBtn);
      switchSeg.appendChild(swBgBtn);
      switchRow.appendChild(switchSeg);
      card.appendChild(switchRow);

      var actions = createEl(doc, 'div', 'ah-actions');
      var btnTrigger = createEl(doc, 'button', 'ah-btn is-primary', '立即开新窗续跑');
      btnTrigger.type = 'button';
      btnTrigger.addEventListener('click', function () { runAction('triggerNow'); });

      var btnSim = createEl(doc, 'button', 'ah-btn', '模拟倒计时演练');
      btnSim.type = 'button';
      btnSim.addEventListener('click', function () { runAction('simulate'); });

      var btnCopy = createEl(doc, 'button', 'ah-btn', '复制交接单');
      btnCopy.type = 'button';
      btnCopy.addEventListener('click', function () { runAction('copyBrief'); });

      var btnConsole = createEl(doc, 'button', 'ah-btn', '打开网页控制台');
      btnConsole.type = 'button';
      btnConsole.addEventListener('click', function () {
        var targetUrl = consoleUrl || bridgeUrl;
        if (targetUrl && typeof globalScope.open === 'function') {
          globalScope.open(targetUrl, '_blank', 'noopener');
        }
      });

      actions.appendChild(btnTrigger);
      actions.appendChild(btnSim);
      actions.appendChild(btnCopy);
      actions.appendChild(btnConsole);
      card.appendChild(actions);

      var toastEl = createEl(doc, 'div', 'ah-toast', '');
      card.appendChild(toastEl);

      popoverShadow.appendChild(styleEl);
      popoverShadow.appendChild(card);

      popRefs = {
        statusBadge: statusBadge,
        ctxVal: ctxVal,
        barFill: barFill,
        warnTick: warnTick,
        handoffTick: handoffTick,
        cacheVal: cacheVal,
        chainVal: chainVal,
        enabledChk: enabledSw.chk,
        modeAutoBtn: modeAutoBtn,
        modeNotifyBtn: modeNotifyBtn,
        warnVal: warnVal,
        warnInput: warnInput,
        handoffVal: handoffVal,
        handoffInput: handoffInput,
        swNavBtn: swNavBtn,
        swBgBtn: swBgBtn,
        toastEl: toastEl,
      };

      return popoverHost;
    }

    function openPopover() {
      ensurePopover();
      state.popoverOpen = true;
      popoverHost.setAttribute('data-theme', detectDarkTheme(doc) ? 'dark' : 'light');
      if (doc.body && popoverHost.parentElement !== doc.body) {
        doc.body.appendChild(popoverHost);
      }
      positionPopover();
      renderStatus();
    }

    function closePopover() {
      state.popoverOpen = false;
      if (popoverHost && popoverHost.parentElement) {
        popoverHost.parentElement.removeChild(popoverHost);
      }
    }

    function togglePopover() {
      if (state.popoverOpen) closePopover();
      else openPopover();
    }

    function ensureBanner(show, tone, text) {
      var inputBox = findInputBox(doc);
      if (!show || !inputBox) {
        if (bannerHost && bannerHost.parentElement) {
          bannerHost.parentElement.removeChild(bannerHost);
        }
        return;
      }
      if (!bannerHost) {
        bannerHost = doc.createElement('div');
        bannerHost.id = BANNER_ID;
        bannerShadow = bannerHost.attachShadow({ mode: 'open' });
        var styleEl = createEl(doc, 'style', '', BANNER_CSS);
        var wrap = createEl(doc, 'div', 'ah-banner');
        var msgEl = createEl(doc, 'div', 'ah-banner-msg');
        var btns = createEl(doc, 'div', 'ah-banner-btns');

        var nowBtn = createEl(doc, 'button', 'ah-b-btn is-primary', '立即交接');
        nowBtn.type = 'button';
        nowBtn.addEventListener('click', function () { runAction('triggerNow'); });

        var snoozeBtn = createEl(doc, 'button', 'ah-b-btn', '推迟 5 分钟');
        snoozeBtn.type = 'button';
        snoozeBtn.addEventListener('click', function () { runAction('snooze'); });

        var cancelBtn = createEl(doc, 'button', 'ah-b-btn', '取消本次');
        cancelBtn.type = 'button';
        cancelBtn.addEventListener('click', function () { runAction('cancel'); });

        btns.appendChild(nowBtn);
        btns.appendChild(snoozeBtn);
        btns.appendChild(cancelBtn);
        wrap.appendChild(msgEl);
        wrap.appendChild(btns);
        bannerShadow.appendChild(styleEl);
        bannerShadow.appendChild(wrap);
        bannerRefs = { wrap: wrap, msgEl: msgEl };
      }

      bannerHost.setAttribute('data-theme', detectDarkTheme(doc) ? 'dark' : 'light');
      bannerRefs.wrap.setAttribute('data-tone', tone || 'warn');
      bannerRefs.msgEl.textContent = text;

      if (inputBox.parentElement) {
        if (bannerHost.parentElement !== inputBox.parentElement || bannerHost.nextElementSibling !== inputBox) {
          inputBox.parentElement.insertBefore(bannerHost, inputBox);
        }
      } else if (doc.body && bannerHost.parentElement !== doc.body) {
        doc.body.appendChild(bannerHost);
      }
    }

    function renderStatus() {
      ensurePillMounted();
      var data = state.lastStatus;
      var cfg = (data && data.config) || { enabled: true, mode: 'auto', warnPercent: 75, handoffPercent: 85, switchBehavior: 'navigate' };
      var snap = (data && data.snapshot) || null;
      var dec = (data && data.decision) || null;
      var lineage = (data && data.lineage) || null;

      var pct = snap && typeof snap.percent === 'number' ? Math.round(snap.percent) : 0;
      var cachePct = snap && typeof snap.stepCacheHitPercent === 'number' ? Math.round(snap.stepCacheHitPercent) : 0;
      var handoffPct = Number(cfg.handoffPercent || 85);
      var phaseInfo = getPhaseLabel(dec, cfg);

      var livePill = doc.getElementById(LIVE_METRICS_PILL_ID);
      var hasCodexPill = Boolean(livePill && livePill.style && livePill.style.display !== 'none');

      var rowWidth = state.lastFooterWidth || 0;
      if (state.mountedFooterRow && typeof state.mountedFooterRow.getBoundingClientRect === 'function') {
        try {
          var rect = state.mountedFooterRow.getBoundingClientRect();
          if (rect && Number(rect.width) > 0) {
            rowWidth = Number(rect.width);
            state.lastFooterWidth = rowWidth;
          }
        } catch (_) {}
      }
      var isUltraCompact = rowWidth > 0 && rowWidth < 430;
      var isCompact = rowWidth > 0 && rowWidth < 620;

      if (pillBtnEl) {
        pillBtnEl.title =
          '上下文 ' +
          pct +
          '% · 缓存命中 ' +
          cachePct +
          '% · 自动续接阈值 ' +
          handoffPct +
          '%（' +
          phaseInfo.text +
          '，点击打开设置）';
      }

      if (pillDotEl && pillLabelEl) {
        pillDotEl.setAttribute('data-tone', phaseInfo.tone);
        if (cfg.enabled === false) {
          if (hasCodexPill) {
            pillLabelEl.textContent = '🔄 续接 关';
          } else if (isUltraCompact) {
            pillLabelEl.textContent = '续接 关';
          } else if (isCompact) {
            pillLabelEl.textContent = pct + '% · 续接 关';
          } else {
            pillLabelEl.textContent = '⚪ Ctx ' + pct + '% · 缓存 ' + cachePct + '% · 续接 关';
          }
        } else if (dec && (dec.phase === 'countdown' || dec.simulationActive)) {
          if (hasCodexPill || isUltraCompact) {
            pillLabelEl.textContent = '⏳ ' + dec.countdownLeftSec + 's 续接';
          } else if (isCompact) {
            pillLabelEl.textContent = '⏳ ' + dec.countdownLeftSec + 's · ' + pct + '%';
          } else {
            pillLabelEl.textContent = '🔴 Ctx ' + pct + '% · 倒计时 ' + dec.countdownLeftSec + 's · 续接 ' + handoffPct + '%';
          }
        } else if (hasCodexPill) {
          pillLabelEl.textContent = '🔄 续接 ' + handoffPct + '%';
        } else if (isUltraCompact) {
          pillLabelEl.textContent = '续接 ' + handoffPct + '%';
        } else if (isCompact) {
          pillLabelEl.textContent = pct + '% · 续接 ' + handoffPct + '%';
        } else {
          var icon = phaseInfo.tone === 'danger' ? '🔴' : phaseInfo.tone === 'warn' ? '🟡' : '🟢';
          pillLabelEl.textContent = icon + ' Ctx ' + pct + '% · 缓存 ' + cachePct + '% · 续接 ' + handoffPct + '%';
        }
      }

      if (popRefs && state.popoverOpen) {
        popRefs.statusBadge.textContent = phaseInfo.text;
        popRefs.statusBadge.setAttribute('data-tone', phaseInfo.tone);

        var popWarnPct = Math.min(98, Math.max(2, Number(cfg.warnPercent || 75)));
        var popHandoffPct = Math.min(98, Math.max(2, Number(cfg.handoffPercent || 85)));
        popRefs.warnTick.style.left = popWarnPct + '%';
        popRefs.handoffTick.style.left = popHandoffPct + '%';

        var popBarTone = phaseInfo.tone === 'danger' ? 'danger' : phaseInfo.tone === 'warn' ? 'warn' : 'good';
        if (snap && snap.exists) {
          popRefs.ctxVal.textContent = pct + '% (' + formatTokensShort(snap.usedTokens) + ' / ' + formatTokensShort(snap.maxTokens) + ')';
          popRefs.barFill.style.width = Math.min(100, Math.max(0, pct)) + '%';
          popRefs.barFill.setAttribute('data-tone', popBarTone);
          popRefs.cacheVal.textContent = '本轮 ' + cachePct + '% · 累计 ' + Math.round(snap.sessionCacheHitPercent || 0) + '%';
        } else {
          popRefs.ctxVal.textContent = '未检测到活动会话';
          popRefs.barFill.style.width = '0%';
          popRefs.barFill.setAttribute('data-tone', 'good');
          popRefs.cacheVal.textContent = '等待首轮采样';
        }

        var depth = dec && typeof dec.chainDepth === 'number' ? dec.chainDepth : (lineage && lineage.chainDepth) || 0;
        var handoffNum = resolvePositiveInt(lineage && lineage.handoffNumber);
        var modelName = resolveSnapshotModelName(snap);
        var relayLabel = handoffNum > 0
          ? '续接 #' + handoffNum + ' · 第 ' + depth + ' 代'
          : (depth > 0 ? '续接 #' + depth + ' · 第 ' + depth + ' 代' : '原会话 · 0 次续接');
        popRefs.chainVal.textContent = modelName
          ? relayLabel + ' · ' + modelName
          : relayLabel + ' · ' + phaseInfo.text;
        popRefs.chainVal.title = modelName
          ? '当前模型：' + modelName + ' · ' + relayLabel + ' · ' + phaseInfo.text
          : relayLabel + ' · ' + phaseInfo.text;

        popRefs.enabledChk.checked = cfg.enabled !== false;
        popRefs.modeAutoBtn.setAttribute('data-active', cfg.mode === 'auto' ? '1' : '0');
        popRefs.modeNotifyBtn.setAttribute('data-active', cfg.mode === 'notify' ? '1' : '0');
        popRefs.warnVal.textContent = String(cfg.warnPercent) + '%';
        popRefs.warnInput.value = String(cfg.warnPercent);
        popRefs.handoffVal.textContent = String(cfg.handoffPercent) + '%';
        popRefs.handoffInput.value = String(cfg.handoffPercent);
        popRefs.swNavBtn.setAttribute('data-active', cfg.switchBehavior === 'navigate' ? '1' : '0');
        popRefs.swBgBtn.setAttribute('data-active', cfg.switchBehavior === 'background' ? '1' : '0');
      }

      var showBanner = Boolean(
        dec && (dec.simulationActive || dec.phase === 'countdown' || dec.phase === 'waiting_idle' || dec.phase === 'typing_paused' || dec.phase === 'notify_only')
      );
      if (showBanner) {
        var bannerText = '';
        var bannerTone = 'warn';
        if (dec.simulationActive) {
          bannerText = '演练模式 · ⏳ 即将保存交接包并开新窗续跑（' + dec.countdownLeftSec + 's）';
          bannerTone = 'danger';
        } else if (dec.phase === 'countdown') {
          bannerText = '⏳ 即将保存交接包并开新窗续跑（' + dec.countdownLeftSec + 's）';
          bannerTone = 'danger';
        } else if (dec.phase === 'waiting_idle') {
          bannerText = '⏸ 上下文已达 ' + pct + '%，待本轮收尾后自动续接';
        } else if (dec.phase === 'typing_paused') {
          bannerText = '⌨️ 检测到正在输入，已暂停倒计时（' + dec.countdownLeftSec + 's）';
        } else if (dec.phase === 'notify_only') {
          bannerText = '🟡 上下文已达 ' + pct + '%（仅提醒模式），可手动立即交接';
        }
        ensureBanner(true, bannerTone, bannerText);
      } else {
        ensureBanner(false);
      }

      if (data && data.pendingNavigateTo && data.pendingNavigateTo.newConversationId) {
        var ids = getActiveContextIds();
        maybeNavigateToNewConversation(
          data.pendingNavigateTo.newConversationId,
          data.pendingNavigateTo.switchBehavior,
          ids.projectId
        );
      }

      if (state.settingsTabOpen && settingsPaneHost && settingsRefs) {
        renderSettingsPane();
      }
    }

    function openConsoleUrl() {
      var targetUrl = consoleUrl || bridgeUrl;
      if (targetUrl && typeof globalScope.open === 'function') {
        globalScope.open(targetUrl, '_blank', 'noopener');
      }
    }

    function loadDoctorData() {
      if (state.destroyed || state.doctorLoading) return Promise.resolve(null);
      state.doctorLoading = true;
      setSettingsSaveStatus('体检中...', 'warn');
      return apiRequest('GET', '/api/doctor').then(function (res) {
        state.doctorLoading = false;
        if (state.destroyed) return null;
        if (res && res.checks) {
          state.doctorData = res;
          setSettingsSaveStatus('已保存', 'good');
        } else {
          setSettingsSaveStatus((res && res.error) || '体检加载失败', 'danger');
        }
        renderSettingsPane();
        return res;
      });
    }

    function clearChildren(el) {
      if (!el) return;
      while (el.children && el.children.length > 0) {
        el.removeChild(el.children[el.children.length - 1]);
      }
    }

    function isFocusedInSettings(el) {
      return Boolean(el && settingsPaneShadow && settingsPaneShadow.activeElement === el);
    }

    function makeSettingsSlider(labelText, descText, minVal, maxVal, unitSuffix, onCommit) {
      var row = createEl(doc, 'div', 'ah-sp-row-col');
      var head = createEl(doc, 'div', 'ah-slider-head');
      var info = createEl(doc, 'div', 'ah-sp-row-info');
      info.appendChild(createEl(doc, 'span', 'ah-sp-row-label', labelText));
      if (descText) info.appendChild(createEl(doc, 'span', 'ah-sp-row-desc', descText));
      head.appendChild(info);
      var valEl = createEl(doc, 'span', 'ah-val-pill', '');
      head.appendChild(valEl);
      var input = doc.createElement('input');
      input.type = 'range';
      input.className = 'ah-range';
      input.min = String(minVal);
      input.max = String(maxVal);
      input.addEventListener('input', function () {
        valEl.textContent = input.value + unitSuffix;
      });
      input.addEventListener('change', function () {
        onCommit(Number(input.value));
      });
      row.appendChild(head);
      row.appendChild(input);
      return { row: row, valEl: valEl, input: input };
    }

    function makeSettingsSegRow(labelText, descText, btnALabel, btnBLabel, onPickA, onPickB) {
      var row = createEl(doc, 'div', 'ah-sp-row');
      var info = createEl(doc, 'div', 'ah-sp-row-info');
      info.appendChild(createEl(doc, 'span', 'ah-sp-row-label', labelText));
      if (descText) info.appendChild(createEl(doc, 'span', 'ah-sp-row-desc', descText));
      row.appendChild(info);
      var seg = createEl(doc, 'div', 'ah-seg');
      var btnA = createEl(doc, 'button', '', btnALabel);
      btnA.type = 'button';
      btnA.addEventListener('click', onPickA);
      var btnB = createEl(doc, 'button', '', btnBLabel);
      btnB.type = 'button';
      btnB.addEventListener('click', onPickB);
      seg.appendChild(btnA);
      seg.appendChild(btnB);
      row.appendChild(seg);
      return { row: row, btnA: btnA, btnB: btnB };
    }

    function makeSettingsToggleRow(labelText, descText, onToggle) {
      var row = createEl(doc, 'div', 'ah-sp-row');
      var info = createEl(doc, 'div', 'ah-sp-row-info');
      info.appendChild(createEl(doc, 'span', 'ah-sp-row-label', labelText));
      if (descText) info.appendChild(createEl(doc, 'span', 'ah-sp-row-desc', descText));
      row.appendChild(info);
      var sw = createToggleSwitch(doc, labelText, onToggle);
      row.appendChild(sw.el);
      return { row: row, chk: sw.chk };
    }

    function ensureSettingsPane() {
      if (settingsPaneHost) return settingsPaneHost;
      settingsPaneHost = doc.createElement('div');
      settingsPaneHost.id = SETTINGS_PANE_ID;
      settingsPaneHost.setAttribute('translate', 'no');
      settingsPaneShadow = settingsPaneHost.attachShadow({ mode: 'open' });

      var styleEl = createEl(doc, 'style', '', SETTINGS_PANE_CSS);
      var wrap = createEl(doc, 'div', 'ah-sp-wrap');

      // Header
      var hdr = createEl(doc, 'div', 'ah-sp-hdr');
      var titleGroup = createEl(doc, 'div', 'ah-sp-title-group');
      var brandBox = createEl(doc, 'span', 'ah-sp-brand');
      brandBox.appendChild(buildBrandMarkSvg(doc, 18));
      var titleStack = createEl(doc, 'div', 'ah-sp-title-stack');
      var titleLine = createEl(doc, 'div', 'ah-sp-title-line');
      var titleEl = createEl(doc, 'h2', 'ah-sp-title', '自动续接助手');
      var verBadge = createEl(doc, 'span', 'ah-sp-ver', RELEASE_VERSION);
      var saveStateEl = createEl(doc, 'span', 'ah-sp-save-state', state.settingsSaveText);
      saveStateEl.setAttribute('data-tone', state.settingsSaveTone);
      titleLine.appendChild(titleEl);
      titleLine.appendChild(verBadge);
      titleLine.appendChild(saveStateEl);
      titleStack.appendChild(titleLine);
      titleStack.appendChild(createEl(doc, 'span', 'ah-sp-sub', '本地回环零损耗遥测 · 高保真自动交接续跑引擎'));
      titleGroup.appendChild(brandBox);
      titleGroup.appendChild(titleStack);

      var hdrActions = createEl(doc, 'div', 'ah-sp-hdr-actions');
      var btnRefreshDoc = createEl(doc, 'button', 'ah-sp-btn', '刷新体检');
      btnRefreshDoc.type = 'button';
      btnRefreshDoc.addEventListener('click', function () {
        refreshStatus();
        loadDoctorData();
      });
      var btnWebConsole = createEl(doc, 'button', 'ah-sp-btn', '网页控制台');
      btnWebConsole.type = 'button';
      btnWebConsole.addEventListener('click', openConsoleUrl);
      hdrActions.appendChild(btnRefreshDoc);
      hdrActions.appendChild(btnWebConsole);
      hdr.appendChild(titleGroup);
      hdr.appendChild(hdrActions);
      wrap.appendChild(hdr);

      // Card 1: Current session real-time status (3-column KPI + gradient progress bar)
      var cardStatus = createEl(doc, 'section', 'ah-sp-card');
      var cardStatusHdr = createEl(doc, 'div', 'ah-sp-card-hdr');
      cardStatusHdr.appendChild(createEl(doc, 'h3', 'ah-sp-card-title', '当前会话实时状态'));
      var phaseBadge = createEl(doc, 'span', 'ah-sp-badge', '待命');
      cardStatusHdr.appendChild(phaseBadge);
      cardStatus.appendChild(cardStatusHdr);

      var kpiGrid = createEl(doc, 'div', 'ah-kpi-grid');

      var kpiCtx = createEl(doc, 'div', 'ah-kpi-tile');
      kpiCtx.appendChild(createEl(doc, 'span', 'ah-kpi-label', '上下文占用'));
      var ctxPctVal = createEl(doc, 'span', 'ah-kpi-val', '--');
      var ctxSubVal = createEl(doc, 'span', 'ah-kpi-sub', '等待会话遥测');
      kpiCtx.appendChild(ctxPctVal);
      kpiCtx.appendChild(ctxSubVal);

      var kpiCache = createEl(doc, 'div', 'ah-kpi-tile');
      kpiCache.appendChild(createEl(doc, 'span', 'ah-kpi-label', 'Prefix 缓存命中'));
      var cachePctVal = createEl(doc, 'span', 'ah-kpi-val', '--');
      var cacheSubVal = createEl(doc, 'span', 'ah-kpi-sub', '本轮与累计命中');
      kpiCache.appendChild(cachePctVal);
      kpiCache.appendChild(cacheSubVal);

      var kpiModel = createEl(doc, 'div', 'ah-kpi-tile');
      kpiModel.appendChild(createEl(doc, 'span', 'ah-kpi-label', '接力与当前模型'));
      var modelVal = createEl(doc, 'span', 'ah-kpi-val is-mono', '自动检测');
      var chainSubVal = createEl(doc, 'span', 'ah-kpi-sub', '第 0 代 · 待命');
      kpiModel.appendChild(modelVal);
      kpiModel.appendChild(chainSubVal);

      kpiGrid.appendChild(kpiCtx);
      kpiGrid.appendChild(kpiCache);
      kpiGrid.appendChild(kpiModel);
      cardStatus.appendChild(kpiGrid);

      var track = createEl(doc, 'div', 'ah-bar-track');
      var barFill = createEl(doc, 'div', 'ah-bar-fill');
      var warnTick = createEl(doc, 'div', 'ah-bar-tick');
      var handoffTick = createEl(doc, 'div', 'ah-bar-tick');
      track.appendChild(barFill);
      track.appendChild(warnTick);
      track.appendChild(handoffTick);

      var barLegend = createEl(doc, 'div', 'ah-bar-legend');
      var barLegendLeft = createEl(doc, 'span', '', '窗口水位进度');
      var barLegendRight = createEl(doc, 'span', '', '预警 75% · 自动交接 85%');
      barLegend.appendChild(barLegendLeft);
      barLegend.appendChild(barLegendRight);

      var statusActions = createEl(doc, 'div', 'ah-sp-actions');
      var btnTrigger = createEl(doc, 'button', 'ah-sp-btn is-primary', '立即开新窗续跑');
      btnTrigger.type = 'button';
      btnTrigger.addEventListener('click', function () { runAction('triggerNow'); });
      var btnSim = createEl(doc, 'button', 'ah-sp-btn', '模拟 8 秒倒计时');
      btnSim.type = 'button';
      btnSim.addEventListener('click', function () { runAction('simulate'); });
      var btnCopy = createEl(doc, 'button', 'ah-sp-btn', '仅复制交接单');
      btnCopy.type = 'button';
      btnCopy.addEventListener('click', function () { runAction('copyBrief'); });
      statusActions.appendChild(btnTrigger);
      statusActions.appendChild(btnSim);
      statusActions.appendChild(btnCopy);

      cardStatus.appendChild(track);
      cardStatus.appendChild(barLegend);
      cardStatus.appendChild(statusActions);
      wrap.appendChild(cardStatus);

      // Card 2: Core handoff settings
      var cardConfig = createEl(doc, 'section', 'ah-sp-card');
      cardConfig.appendChild(createEl(doc, 'h3', 'ah-sp-card-title', '核心续接设置'));

      var enabledToggle = makeSettingsToggleRow(
        '启用自动续接',
        '实时监测上下文水位并在达到阈值时触发保护与接力',
        function (checked) {
          savePatch({ enabled: checked });
        }
      );
      var modeSeg = makeSettingsSegRow(
        '触发模式',
        '自动模式将在倒计时结束后创建新会话并锁定当前模型续跑',
        '自动开新窗',
        '仅倒计时提醒',
        function () { savePatch({ mode: 'auto' }); },
        function () { savePatch({ mode: 'notify' }); }
      );
      var switchSeg = makeSettingsSegRow(
        '新窗口打开方式',
        '决定自动建窗后是直接切换过去还是在后台静默就绪',
        '自动跳进新窗口',
        '后台静默创建',
        function () { savePatch({ switchBehavior: 'navigate' }); },
        function () { savePatch({ switchBehavior: 'background' }); }
      );
      var warnCtrl = makeSettingsSlider(
        '提醒线 warnPercent',
        '达到该占用率后胶囊变黄预警，自动保持至少低于交接线 5%',
        5,
        95,
        '%',
        function (v) { savePatch({ warnPercent: v }); }
      );
      var handoffCtrl = makeSettingsSlider(
        '自动续接线 handoffPercent',
        '达到该占用率且当前回合收尾后进入交接倒计时',
        10,
        98,
        '%',
        function (v) { savePatch({ handoffPercent: v }); }
      );
      var countdownCtrl = makeSettingsSlider(
        '倒计时秒数 countdownSec',
        '交接前的可取消缓冲窗口，输入文字时自动暂停倒计时',
        3,
        60,
        's',
        function (v) { savePatch({ countdownSec: v }); }
      );

      var chainRowCfg = createEl(doc, 'div', 'ah-sp-row');
      var chainInfo = createEl(doc, 'div', 'ah-sp-row-info');
      chainInfo.appendChild(createEl(doc, 'span', 'ah-sp-row-label', '连续无人接管上限 maxChainDepth'));
      chainInfo.appendChild(createEl(doc, 'span', 'ah-sp-row-desc', '防无限套娃熔断护栏，用户再次输入后自动清零'));
      chainRowCfg.appendChild(chainInfo);
      var chainInput = doc.createElement('input');
      chainInput.type = 'number';
      chainInput.className = 'ah-sp-num';
      chainInput.min = '1';
      chainInput.max = '10';
      chainInput.addEventListener('change', function () {
        var n = Math.min(10, Math.max(1, Math.round(Number(chainInput.value) || 2)));
        chainInput.value = String(n);
        savePatch({ maxChainDepth: n });
      });
      chainRowCfg.appendChild(chainInput);

      var clipToggle = makeSettingsToggleRow(
        '复制交接单到剪贴板',
        '触发交接时同步将脱敏后的交接简报写入系统剪贴板兜底',
        function (checked) {
          savePatch({ copyToClipboard: checked });
        }
      );
      var notifyToggle = makeSettingsToggleRow(
        '系统桌面通知',
        '完成交接或触发预警时发送本地桌面系统通知',
        function (checked) {
          savePatch({ desktopNotify: checked });
        }
      );

      cardConfig.appendChild(enabledToggle.row);
      cardConfig.appendChild(modeSeg.row);
      cardConfig.appendChild(switchSeg.row);
      cardConfig.appendChild(warnCtrl.row);
      cardConfig.appendChild(handoffCtrl.row);
      cardConfig.appendChild(countdownCtrl.row);
      cardConfig.appendChild(chainRowCfg);
      cardConfig.appendChild(clipToggle.row);
      cardConfig.appendChild(notifyToggle.row);
      wrap.appendChild(cardConfig);

      // Card 3: 7-item green health check
      var cardDoctor = createEl(doc, 'section', 'ah-sp-card');
      var cardDoctorHdr = createEl(doc, 'div', 'ah-sp-card-hdr');
      cardDoctorHdr.appendChild(createEl(doc, 'h3', 'ah-sp-card-title', '绿灯环境体检表 · 7 项'));
      var doctorSummaryBadge = createEl(doc, 'span', 'ah-sp-badge', '待检测');
      cardDoctorHdr.appendChild(doctorSummaryBadge);
      cardDoctor.appendChild(cardDoctorHdr);
      var doctorList = createEl(doc, 'div', 'ah-doc-list');
      cardDoctor.appendChild(doctorList);
      wrap.appendChild(cardDoctor);

      // Card 4: Recent handoffs
      var cardHistory = createEl(doc, 'section', 'ah-sp-card');
      var cardHistoryHdr = createEl(doc, 'div', 'ah-sp-card-hdr');
      cardHistoryHdr.appendChild(createEl(doc, 'h3', 'ah-sp-card-title', '最近交接记录'));
      var historyCountBadge = createEl(doc, 'span', 'ah-sp-ver', '0 条');
      cardHistoryHdr.appendChild(historyCountBadge);
      cardHistory.appendChild(cardHistoryHdr);
      var historyList = createEl(doc, 'div', 'ah-hist-list');
      cardHistory.appendChild(historyList);
      wrap.appendChild(cardHistory);

      // Card 5: About, Acknowledgments & Disclaimer
      var cardAbout = createEl(doc, 'section', 'ah-sp-card');
      var cardAboutHdr = createEl(doc, 'div', 'ah-sp-card-hdr');
      cardAboutHdr.appendChild(createEl(doc, 'h3', 'ah-sp-card-title', '关于、致谢与免责声明'));
      cardAboutHdr.appendChild(createEl(doc, 'span', 'ah-sp-ver', 'MIT · Local Only'));
      cardAbout.appendChild(cardAboutHdr);

      cardAbout.appendChild(
        createEl(
          doc,
          'p',
          'ah-about-lead',
          '衷心感谢 Google Gemini & Antigravity 提供的 AI 协同工程能力与原生运行时生态，以及以下启发本项目架构与交互设计的开源插件原作者与社区贡献者：'
        )
      );

      var creditChips = createEl(doc, 'div', 'ah-credit-chips');
      var highlightedCredits = ['Google Gemini & Antigravity', 'antigravity-codex-theme'];
      for (var hc = 0; hc < highlightedCredits.length; hc++) {
        creditChips.appendChild(createEl(doc, 'span', 'ah-credit-chip is-highlight', highlightedCredits[hc]));
      }
      var communityCredits = [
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
      for (var cc = 0; cc < communityCredits.length; cc++) {
        creditChips.appendChild(createEl(doc, 'span', 'ah-credit-chip', communityCredits[cc]));
      }
      cardAbout.appendChild(creditChips);

      cardAbout.appendChild(
        createEl(
          doc,
          'div',
          'ah-disclaimer-box',
          '免责声明：本工具为社区独立开源项目，与 Google LLC 或 Antigravity 官方团队无任何隶属或背书关系。全部源码基于 MIT License 按“现状（AS-IS）”提供，不作任何明示或暗示担保；所有监控与交接均 100% 运行在本地回环（127.0.0.1），不上传任何聊天记录或凭证，请自行评估风险并在外发交接归档前复核脱敏内容。'
        )
      );
      wrap.appendChild(cardAbout);

      settingsPaneShadow.appendChild(styleEl);
      settingsPaneShadow.appendChild(wrap);

      settingsRefs = {
        saveStateEl: saveStateEl,
        phaseBadge: phaseBadge,
        ctxPctVal: ctxPctVal,
        ctxSubVal: ctxSubVal,
        cachePctVal: cachePctVal,
        cacheSubVal: cacheSubVal,
        modelVal: modelVal,
        chainSubVal: chainSubVal,
        barFill: barFill,
        warnTick: warnTick,
        handoffTick: handoffTick,
        barLegendRight: barLegendRight,
        enabledChk: enabledToggle.chk,
        modeAutoBtn: modeSeg.btnA,
        modeNotifyBtn: modeSeg.btnB,
        swNavBtn: switchSeg.btnA,
        swBgBtn: switchSeg.btnB,
        warnVal: warnCtrl.valEl,
        warnInput: warnCtrl.input,
        handoffVal: handoffCtrl.valEl,
        handoffInput: handoffCtrl.input,
        countdownVal: countdownCtrl.valEl,
        countdownInput: countdownCtrl.input,
        chainInput: chainInput,
        clipChk: clipToggle.chk,
        notifyChk: notifyToggle.chk,
        doctorSummaryBadge: doctorSummaryBadge,
        doctorList: doctorList,
        historyCountBadge: historyCountBadge,
        historyList: historyList,
      };

      return settingsPaneHost;
    }

    function renderSettingsPane() {
      if (!settingsPaneHost || !settingsRefs) return;
      settingsPaneHost.setAttribute('data-theme', detectDarkTheme(doc) ? 'dark' : 'light');
      settingsRefs.saveStateEl.textContent = state.settingsSaveText;
      settingsRefs.saveStateEl.setAttribute('data-tone', state.settingsSaveTone);

      var data = state.lastStatus;
      var cfg = (data && data.config) || {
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
      var snap = (data && data.snapshot) || null;
      var dec = (data && data.decision) || null;
      var lineage = (data && data.lineage) || null;
      var pct = snap && typeof snap.percent === 'number' ? Math.round(snap.percent) : 0;
      var cachePct = snap && typeof snap.stepCacheHitPercent === 'number' ? Math.round(snap.stepCacheHitPercent) : 0;
      var phaseInfo = getPhaseLabel(dec, cfg);

      settingsRefs.phaseBadge.textContent = phaseInfo.text;
      settingsRefs.phaseBadge.setAttribute('data-tone', phaseInfo.tone);

      var warnPct = Math.min(98, Math.max(2, Number(cfg.warnPercent || 75)));
      var handoffPct = Math.min(98, Math.max(2, Number(cfg.handoffPercent || 85)));
      settingsRefs.warnTick.style.left = warnPct + '%';
      settingsRefs.handoffTick.style.left = handoffPct + '%';
      settingsRefs.barLegendRight.textContent = '预警 ' + warnPct + '% · 自动交接 ' + handoffPct + '%';

      var spBarTone = phaseInfo.tone === 'danger' ? 'danger' : phaseInfo.tone === 'warn' ? 'warn' : 'good';
      if (snap && snap.exists) {
        settingsRefs.ctxPctVal.textContent = pct + '%';
        settingsRefs.ctxSubVal.textContent = formatTokensShort(snap.usedTokens) + ' / ' + formatTokensShort(snap.maxTokens) + ' tokens';
        settingsRefs.barFill.style.width = Math.min(100, Math.max(0, pct)) + '%';
        settingsRefs.barFill.setAttribute('data-tone', spBarTone);
        settingsRefs.cachePctVal.textContent = cachePct + '%';
        settingsRefs.cacheSubVal.textContent = '本轮命中 · 累计 ' + Math.round(snap.sessionCacheHitPercent || 0) + '%';
      } else {
        settingsRefs.ctxPctVal.textContent = '--';
        settingsRefs.ctxSubVal.textContent = '未检测到活动会话';
        settingsRefs.barFill.style.width = '0%';
        settingsRefs.barFill.setAttribute('data-tone', 'good');
        settingsRefs.cachePctVal.textContent = '--';
        settingsRefs.cacheSubVal.textContent = '等待首轮采样';
      }

      var depth = dec && typeof dec.chainDepth === 'number' ? dec.chainDepth : (lineage && lineage.chainDepth) || 0;
      var handoffNum = resolvePositiveInt(lineage && lineage.handoffNumber);
      var modelName = resolveSnapshotModelName(snap);
      var sessionRelayLabel = handoffNum > 0
        ? '续接 #' + handoffNum + ' · 第 ' + depth + ' 代'
        : (depth > 0 ? '续接 #' + depth + ' · 第 ' + depth + ' 代' : '原会话 · 0 次续接');
      settingsRefs.modelVal.textContent = modelName || (handoffNum > 0 ? '续接 #' + handoffNum : '第 ' + depth + ' 代');
      settingsRefs.modelVal.title = modelName ? '当前检测模型：' + modelName : '模型将在首个生成步后自动识别';
      settingsRefs.chainSubVal.textContent = sessionRelayLabel + ' · ' + phaseInfo.text;

      settingsRefs.enabledChk.checked = cfg.enabled !== false;
      settingsRefs.modeAutoBtn.setAttribute('data-active', cfg.mode === 'auto' ? '1' : '0');
      settingsRefs.modeNotifyBtn.setAttribute('data-active', cfg.mode === 'notify' ? '1' : '0');
      settingsRefs.swNavBtn.setAttribute('data-active', cfg.switchBehavior === 'navigate' ? '1' : '0');
      settingsRefs.swBgBtn.setAttribute('data-active', cfg.switchBehavior === 'background' ? '1' : '0');

      if (!isFocusedInSettings(settingsRefs.warnInput)) {
        settingsRefs.warnVal.textContent = String(cfg.warnPercent) + '%';
        settingsRefs.warnInput.value = String(cfg.warnPercent);
      }
      if (!isFocusedInSettings(settingsRefs.handoffInput)) {
        settingsRefs.handoffVal.textContent = String(cfg.handoffPercent) + '%';
        settingsRefs.handoffInput.value = String(cfg.handoffPercent);
      }
      if (!isFocusedInSettings(settingsRefs.countdownInput)) {
        var cdSec = Number(cfg.countdownSec || 8);
        settingsRefs.countdownVal.textContent = String(cdSec) + 's';
        settingsRefs.countdownInput.value = String(cdSec);
      }
      if (!isFocusedInSettings(settingsRefs.chainInput)) {
        settingsRefs.chainInput.value = String(cfg.maxChainDepth !== undefined ? cfg.maxChainDepth : 2);
      }
      settingsRefs.clipChk.checked = cfg.copyToClipboard !== false;
      settingsRefs.notifyChk.checked = cfg.desktopNotify !== false;

      // Render 7-item doctor table
      clearChildren(settingsRefs.doctorList);
      var checks = state.doctorData && state.doctorData.checks;
      if (!checks) {
        settingsRefs.doctorSummaryBadge.textContent = state.doctorLoading ? '体检中' : '待检测';
        settingsRefs.doctorSummaryBadge.setAttribute('data-tone', state.doctorLoading ? 'warn' : 'muted');
        settingsRefs.doctorList.appendChild(createEl(doc, 'div', 'ah-muted', state.doctorLoading ? '正在加载 7 项环境体检...' : '点击右上角“刷新体检”获取最新体检结果'));
      } else {
        var cdpSyncItem = summarizeCdpSync((checks.cdp && checks.cdp.lastSync) || (data && data.daemon && data.daemon.cdp));
        var rows = [
          ['Node.js 运行时 (>= 22.13)', checks.node || {}],
          ['LanguageServer RPC 连通性', checks.languageServer || {}],
          ['agentapi 兜底工具', checks.agentapi || {}],
          ['CDP 调试端口 (DevToolsActivePort)', checks.cdp || {}],
          ['聊天栏胶囊注入状态', cdpSyncItem],
          ['桌面启动器与 CDP/代理配置', checks.desktopEntry || {}],
          ['守护进程与桥接服务', checks.daemon || {}],
        ];
        var passCount = 0;
        for (var i = 0; i < rows.length; i++) {
          var label = rows[i][0];
          var chk = rows[i][1] || {};
          if (chk.ok) passCount += 1;
          var rowEl = createEl(doc, 'div', 'ah-doc-row');
          var leftEl = createEl(doc, 'div', 'ah-doc-left');
          var dotEl = createEl(doc, 'span', 'ah-doc-dot');
          dotEl.setAttribute('data-ok', chk.ok ? '1' : '0');
          var textWrap = createEl(doc, 'div', 'ah-doc-text');
          textWrap.appendChild(createEl(doc, 'span', 'ah-doc-name', label));
          textWrap.appendChild(createEl(doc, 'span', 'ah-doc-detail', chk.detail || (chk.ok ? '就绪' : '未就绪')));
          leftEl.appendChild(dotEl);
          leftEl.appendChild(textWrap);
          var badgeEl = createEl(doc, 'span', 'ah-doc-badge', chk.ok ? '正常' : '需注意');
          badgeEl.setAttribute('data-ok', chk.ok ? '1' : '0');
          rowEl.appendChild(leftEl);
          rowEl.appendChild(badgeEl);
          settingsRefs.doctorList.appendChild(rowEl);
        }
        settingsRefs.doctorSummaryBadge.textContent = passCount + '/' + rows.length + ' 项正常';
        settingsRefs.doctorSummaryBadge.setAttribute('data-tone', passCount === rows.length ? 'good' : 'warn');
      }

      // Render recent handoffs
      clearChildren(settingsRefs.historyList);
      var recent = (data && Array.isArray(data.recentHandoffs) && data.recentHandoffs.length > 0)
        ? data.recentHandoffs
        : (lineage && Array.isArray(lineage.history) ? lineage.history : []);
      settingsRefs.historyCountBadge.textContent = (recent ? recent.length : 0) + ' 条';
      if (!recent || recent.length === 0) {
        settingsRefs.historyList.appendChild(createEl(doc, 'div', 'ah-muted', '暂无交接记录'));
      } else {
        for (var h = 0; h < recent.length; h++) {
          var item = recent[h] || {};
          var hEl = createEl(doc, 'div', 'ah-hist-item');
          var hTop = createEl(doc, 'div', 'ah-hist-top');
          var seqNum = resolvePositiveInt(item.handoffNumber) || resolvePositiveInt(item.chainDepth);
          if (seqNum > 0) {
            hTop.appendChild(createEl(doc, 'span', 'ah-hist-num', '续接 #' + seqNum));
          }
          var oldShort = String(item.oldConversationId || '').slice(0, 8) || '--------';
          var newShort = String(item.newConversationId || '').slice(0, 8) || '--------';
          hTop.appendChild(createEl(doc, 'span', 'ah-hist-chip', oldShort + ' → ' + newShort));
          if (item.chainDepth) {
            hTop.appendChild(createEl(doc, 'span', 'ah-hist-depth', '第 ' + item.chainDepth + ' 代'));
          }
          hEl.appendChild(hTop);
          var histTitle = typeof item.title === 'string' ? item.title.trim() : '';
          if (histTitle) {
            hEl.appendChild(createEl(doc, 'div', 'ah-hist-title', histTitle));
          }
          hEl.appendChild(createEl(doc, 'div', 'ah-hist-path', String(item.archivePath || '')));
          settingsRefs.historyList.appendChild(hEl);
        }
      }
    }

    function setHandoffSettingsOpen(open, ctxOverride) {
      var ctx = ctxOverride || findSettingsContext(doc);
      state.settingsTabOpen = Boolean(open);
      globalScope.__ag_handoff_settings_tab_open = Boolean(open);
      var dlg = (ctx && ctx.dlg) || state.observedSettingsDlg;
      var rightPane = (ctx && ctx.rightPane) || state.observedSettingsRightPane;
      if (open) {
        if (dlg) {
          dlg.setAttribute('data-ag-handoff-settings-open', '1');
          dlg.removeAttribute('data-ag-codex-settings-open');
        }
        if (rightPane) {
          rightPane.setAttribute('data-ag-handoff-right-pane', '1');
        }
        if (typeof globalScope.__ag_settings_tab_open !== 'undefined') {
          globalScope.__ag_settings_tab_open = false;
        }
        ensureSettingsPane();
        if (rightPane && settingsPaneHost.parentElement !== rightPane) {
          rightPane.appendChild(settingsPaneHost);
        }
        renderSettingsPane();
        refreshStatus();
        loadDoctorData();
      } else {
        if (dlg) {
          dlg.removeAttribute('data-ag-handoff-settings-open');
        }
      }
    }

    function onSettingsSidebarClickCapture(ev) {
      if (state.destroyed) return;
      var t = ev && ev.target;
      var btn = null;
      if (t && typeof t.closest === 'function') {
        btn = t.closest('button');
      } else {
        var cur = t;
        while (cur) {
          if (cur.tagName && String(cur.tagName).toUpperCase() === 'BUTTON') {
            btn = cur;
            break;
          }
          cur = cur.parentElement;
        }
      }
      if (btn && btn.id !== SETTINGS_NAV_BTN_ID) {
        setHandoffSettingsOpen(false);
      }
    }

    function ensureSettingsTabMounted() {
      var ctx = findSettingsContext(doc);
      if (!ctx) {
        if (state.observedSettingsSidebar) {
          try {
            state.observedSettingsSidebar.removeEventListener('click', onSettingsSidebarClickCapture, true);
          } catch (_) {}
        }
        state.observedSettingsSidebar = null;
        state.observedSettingsDlg = null;
        state.observedSettingsRightPane = null;
        if (state.settingsTabOpen) {
          state.settingsTabOpen = false;
          globalScope.__ag_handoff_settings_tab_open = false;
        }
        return null;
      }

      var headTarget = doc.head || doc.documentElement || doc.body;
      if (headTarget) {
        if (!settingsStyleEl) {
          var existingStyle = doc.getElementById ? doc.getElementById(SETTINGS_STYLE_ID) : null;
          settingsStyleEl = existingStyle || createEl(doc, 'style', '', SETTINGS_LIGHT_CSS);
          settingsStyleEl.id = SETTINGS_STYLE_ID;
          settingsStyleEl.textContent = SETTINGS_LIGHT_CSS;
        }
        if (settingsStyleEl.parentElement !== headTarget) {
          headTarget.appendChild(settingsStyleEl);
        }
      }

      if (!settingsNavDivider) {
        settingsNavDivider = doc.createElement('div');
        settingsNavDivider.id = SETTINGS_NAV_DIVIDER_ID;
        settingsNavDivider.setAttribute('aria-hidden', 'true');
      }
      if (!settingsNavWrap) {
        settingsNavWrap = doc.createElement('div');
        settingsNavWrap.id = SETTINGS_NAV_WRAP_ID;
        settingsNavBtn = doc.createElement('button');
        settingsNavBtn.id = SETTINGS_NAV_BTN_ID;
        settingsNavBtn.type = 'button';
        settingsNavBtn.setAttribute('data-testid', 'settings-nav-item-AutoHandoff');
        settingsNavBtn.setAttribute('translate', 'no');
        var leftSpan = createEl(doc, 'span', 'ag-handoff-nav-left');
        leftSpan.appendChild(buildSettingsNavIcon(doc));
        leftSpan.appendChild(createEl(doc, 'span', 'ag-handoff-nav-label', '自动续接'));
        var tagSpan = createEl(doc, 'span', 'ag-handoff-nav-tag', RELEASE_VERSION);
        settingsNavBtn.appendChild(leftSpan);
        settingsNavBtn.appendChild(tagSpan);
        settingsNavBtn.addEventListener('click', function () {
          setHandoffSettingsOpen(true);
        });
        settingsNavWrap.appendChild(settingsNavBtn);
      }

      var codexWrap = doc.getElementById ? doc.getElementById(CODEX_SETTINGS_WRAP_ID) : null;
      var navContainer =
        (codexWrap && (codexWrap.parentElement === ctx.firstNavGroup || codexWrap.parentElement === ctx.listRoot))
          ? codexWrap.parentElement
          : ctx.firstNavGroup;
      if (codexWrap && codexWrap.parentElement === navContainer) {
        if (settingsNavDivider.parentElement !== navContainer || codexWrap.nextElementSibling !== settingsNavDivider) {
          navContainer.insertBefore(settingsNavDivider, codexWrap.nextElementSibling || null);
        }
        if (settingsNavWrap.parentElement !== navContainer || settingsNavDivider.nextElementSibling !== settingsNavWrap) {
          navContainer.insertBefore(settingsNavWrap, settingsNavDivider.nextElementSibling || null);
        }
      } else {
        if (settingsNavDivider.parentElement !== navContainer) {
          navContainer.appendChild(settingsNavDivider);
        }
        if (settingsNavWrap.parentElement !== navContainer || settingsNavDivider.nextElementSibling !== settingsNavWrap) {
          navContainer.appendChild(settingsNavWrap);
        }
      }

      ensureSettingsPane();
      if (settingsPaneHost.parentElement !== ctx.rightPane) {
        ctx.rightPane.appendChild(settingsPaneHost);
      }
      ctx.rightPane.setAttribute('data-ag-handoff-right-pane', '1');
      settingsPaneHost.setAttribute('data-theme', detectDarkTheme(doc) ? 'dark' : 'light');

      if (state.observedSettingsSidebar !== ctx.sidebar) {
        if (state.observedSettingsSidebar) {
          try {
            state.observedSettingsSidebar.removeEventListener('click', onSettingsSidebarClickCapture, true);
          } catch (_) {}
        }
        state.observedSettingsSidebar = ctx.sidebar;
        ctx.sidebar.addEventListener('click', onSettingsSidebarClickCapture, true);
      }
      state.observedSettingsDlg = ctx.dlg;
      state.observedSettingsRightPane = ctx.rightPane;

      if (globalScope.__ag_handoff_settings_tab_open === true && ctx.dlg.getAttribute('data-ag-handoff-settings-open') !== '1') {
        setHandoffSettingsOpen(true, ctx);
      }

      return settingsNavBtn;
    }

    function refreshStatus() {
      if (state.destroyed) return Promise.resolve(null);
      var ids = getActiveContextIds();
      var qs = ids.cid ? '?cid=' + encodeURIComponent(ids.cid) : '';
      return apiRequest('GET', '/api/status' + qs).then(function (res) {
        if (res && res.ok) {
          state.lastStatus = res;
          renderStatus();
        }
        return res;
      });
    }

    function onDocClick(e) {
      if (!state.popoverOpen) return;
      if (e && typeof e.composedPath === 'function') {
        try {
          var path = e.composedPath();
          if (path && path.length) {
            if ((pillHost && path.indexOf(pillHost) !== -1) || (popoverHost && path.indexOf(popoverHost) !== -1)) {
              return;
            }
          }
        } catch (_) {}
      }
      var target = e && e.target;
      if (target && (target === pillHost || target === popoverHost || (pillHost && pillHost.contains(target)) || (popoverHost && popoverHost.contains(target)))) {
        return;
      }
      closePopover();
    }

    function onKeyDown(e) {
      if (e && e.key === 'Escape' && state.popoverOpen) {
        closePopover();
      }
    }

    function onPopState() {
      refreshStatus();
    }

    function scheduleEnsureMount() {
      if (state.destroyed || state.mountScheduled) return;
      if (
        pillHost &&
        pillHost.isConnected &&
        state.mountedFooterRow &&
        state.mountedFooterRow.isConnected &&
        !isInUnfocusedPane(state.mountedFooterRow)
      ) {
        if (state.lazyCheckTimer) return;
        state.lazyCheckTimer = globalScope.setTimeout(function () {
          state.lazyCheckTimer = null;
          if (!state.destroyed) {
            ensurePillMounted();
            ensureSettingsTabMounted();
          }
        }, 250);
        return;
      }
      state.mountScheduled = true;
      var run = function () {
        state.mountScheduled = false;
        state.mountRafId = null;
        state.mountUsesRaf = false;
        if (!state.destroyed) {
          ensurePillMounted();
          ensureSettingsTabMounted();
        }
      };
      if (typeof globalScope.requestAnimationFrame === 'function') {
        state.mountUsesRaf = true;
        state.mountRafId = globalScope.requestAnimationFrame(run);
      } else {
        state.mountUsesRaf = false;
        state.mountRafId = globalScope.setTimeout(run, 16);
      }
    }

    doc.addEventListener('click', onDocClick, true);
    doc.addEventListener('keydown', onKeyDown, true);
    if (globalScope.addEventListener) {
      globalScope.addEventListener('popstate', onPopState);
    }

    if (typeof globalScope.MutationObserver === 'function' && doc.body) {
      state.observer = new globalScope.MutationObserver(function () {
        scheduleEnsureMount();
      });
      try {
        state.observer.observe(doc.body, { childList: true, subtree: true });
      } catch (_) {}
    }

    ensurePillMounted();
    ensureSettingsTabMounted();
    renderStatus();
    refreshStatus();

    state.pollTimer = globalScope.setInterval(function () {
      if (doc.hidden) return;
      refreshStatus();
    }, 1000);

    var api = {
      version: version,
      configSig: configSig,
      isHealthy: function () {
        if (state.destroyed) return false;
        var inputBox = findInputBox(doc);
        var ctx = findInputToolbarContext(inputBox, doc);
        if (!ctx || !ctx.leftGroup) return true;
        return Boolean(pillHost && pillHost.isConnected);
      },
      refresh: function () {
        ensurePillMounted();
        ensureSettingsTabMounted();
        return refreshStatus();
      },
      updateStatus: function (statusPayload) {
        state.lastStatus = statusPayload;
        renderStatus();
      },
      destroy: function () {
        state.destroyed = true;
        if (state.pollTimer) globalScope.clearInterval(state.pollTimer);
        if (state.typingTimer) globalScope.clearTimeout(state.typingTimer);
        if (state.lazyCheckTimer) globalScope.clearTimeout(state.lazyCheckTimer);
        if (state.mountRafId !== null) {
          if (state.mountUsesRaf && typeof globalScope.cancelAnimationFrame === 'function') {
            globalScope.cancelAnimationFrame(state.mountRafId);
          } else {
            globalScope.clearTimeout(state.mountRafId);
          }
          state.mountRafId = null;
        }
        if (state.observer) {
          try { state.observer.disconnect(); } catch (_) {}
        }
        if (state.resizeObserver) {
          try { state.resizeObserver.disconnect(); } catch (_) {}
        }
        if (state.observedInputBox) {
          try {
            state.observedInputBox.removeEventListener('input', onInputActivity, true);
            state.observedInputBox.removeEventListener('keydown', onInputActivity, true);
          } catch (_) {}
        }
        if (state.observedSettingsSidebar) {
          try {
            state.observedSettingsSidebar.removeEventListener('click', onSettingsSidebarClickCapture, true);
          } catch (_) {}
        }
        if (state.observedSettingsDlg && state.observedSettingsDlg.removeAttribute) {
          try { state.observedSettingsDlg.removeAttribute('data-ag-handoff-settings-open'); } catch (_) {}
        }
        if (state.observedSettingsRightPane && state.observedSettingsRightPane.removeAttribute) {
          try { state.observedSettingsRightPane.removeAttribute('data-ag-handoff-right-pane'); } catch (_) {}
        }
        doc.removeEventListener('click', onDocClick, true);
        doc.removeEventListener('keydown', onKeyDown, true);
        if (globalScope.removeEventListener) {
          globalScope.removeEventListener('popstate', onPopState);
        }
        if (pillHost && pillHost.parentElement) pillHost.parentElement.removeChild(pillHost);
        if (popoverHost && popoverHost.parentElement) popoverHost.parentElement.removeChild(popoverHost);
        if (bannerHost && bannerHost.parentElement) bannerHost.parentElement.removeChild(bannerHost);
        if (settingsNavDivider && settingsNavDivider.parentElement) settingsNavDivider.parentElement.removeChild(settingsNavDivider);
        if (settingsNavWrap && settingsNavWrap.parentElement) settingsNavWrap.parentElement.removeChild(settingsNavWrap);
        if (settingsPaneHost && settingsPaneHost.parentElement) settingsPaneHost.parentElement.removeChild(settingsPaneHost);
        if (settingsStyleEl && settingsStyleEl.parentElement) settingsStyleEl.parentElement.removeChild(settingsStyleEl);
        if (globalScope.__AG_AUTO_HANDOFF_WIDGET__ === api) {
          delete globalScope.__AG_AUTO_HANDOFF_WIDGET__;
        }
      },
    };

    globalScope.__AG_AUTO_HANDOFF_WIDGET__ = api;
    return { ok: true, version: version };
  }

  globalScope.__agMountAutoHandoffWidget = mountAutoHandoffWidget;
  if (globalScope.__AG_HANDOFF_BOOT__) {
    mountAutoHandoffWidget(globalScope.__AG_HANDOFF_BOOT__);
  }
})(typeof window !== 'undefined' ? window : globalThis);
