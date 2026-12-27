(function codexGlance(look) {
'use strict';
// Codex Glance · MIT · github.com/Issac-Wan/codex-glance
function renderGlance(strip, data, options = {}) {
function measure(data, now = Date.now()) {
  const nonnegative = (value) => Number.isFinite(value) && value >= 0;
  const count = (value) => Number.isSafeInteger(value) && value >= 0;
  const compact = (value) =>
    !nonnegative(value)
      ? '—'
      : value >= 1e6
        ? +(value / 1e6).toFixed(1) + 'M'
        : value >= 1000
          ? +(value / 1000).toFixed(1) + 'k'
          : String(Math.round(value));
  const digits = (number) => (number === null ? '—' : number.toLocaleString('en-US'));
  const percent = (fraction) => Math.round(Math.max(0, Math.min(1, fraction)) * 100);

  // Both counters below describe the same request.
  // Never divide a request-level cache read by a session total or model limit.
  const input =
    !data.contextPending && !data.contextEstimated && count(data.contextTokens)
      ? data.contextTokens
      : null;
  const cached = input > 0 && count(data.cachedIn) && data.cachedIn <= input ? data.cachedIn : null;
  const hitRate = cached === null ? null : (cached / input) * 100;
  const cache = {
    rate: hitRate,
    label: hitRate === null ? '—' : hitRate.toFixed(1) + '%',
    hit: digits(cached),
    miss: digits(cached === null ? null : input - cached),
    total: digits(input),
  };
  const limit = data.maxContextTokens;
  const hasWindow = input !== null && count(limit) && limit > 0;
  const used = hasWindow ? percent(input / limit) : null;
  const hasParts =
    hasWindow && [data.turn0Tokens, data.totalThinkingTokens, data.totalOutputTokens].every(count);
  const first = hasParts ? Math.min(input, data.turn0Tokens) : 0;
  const generated = hasParts
    ? Math.min(input - first, data.totalThinkingTokens + data.totalOutputTokens)
    : 0;
  const sizes = hasParts ? [first, input - first - generated, generated] : [input || 0, 0, 0];
  const context = {
    used,
    label: used === null ? '—' : used + '%',
    summary: hasWindow ? compact(input) + ' / ' + compact(limit) : '等待读数',
    compactions: count(data.compactionCount) ? data.compactionCount + ' 次' : '—',
    parts: sizes.map((value, i) => ({
      width: hasWindow ? (100 * value) / Math.max(limit, input) : 0,
      label: ['初始 ', '读取 ', '生成 '][i] + (hasParts ? compact(value) : '—'),
    })),
  };

  const generation =
    data.requestTimingAvailable === false ? null : data.generation || data.turnSpeed?.generation;
  const tps = nonnegative(generation?.tps) ? generation.tps : null;
  const speed = {
    tps,
    label: tps === null ? '—' : tps.toFixed(1),
    ttft: nonnegative(generation?.ttft) ? generation.ttft.toFixed(1) + ' s' : '—',
    output: compact(generation?.output),
    turn:
      data.turnSpeed?.userStepIndex ?? data.turnMetrics?.startedAtMs ?? generation?.requestIndex,
  };
  const remainingTime = (time) => {
    if (!nonnegative(time)) return '暂无重置时间';
    const minutes = Math.ceil((time - now) / 60000);
    if (minutes <= 0) return '已到重置时间，等待读数';
    const d = Math.floor(minutes / 1440),
      h = Math.floor(minutes / 60) % 24,
      m = minutes % 60;
    return (
      [d && d + ' 天', h && h + ' 小时', m && m + ' 分'].filter(Boolean).slice(0, 2).join(' ') +
      '后重置'
    );
  };
  const windows =
    !data.hideQuota && Array.isArray(data.quotaGroups)
      ? data.quotaGroups.flatMap((g) => (Array.isArray(g?.buckets) ? g.buckets : []))
      : [];
  const stale = !!(
    data.quotaStaleAt ||
    data.quotaPaused ||
    (nonnegative(data.quotaAt) && data.quotaAt > 0 && now - data.quotaAt > 600000)
  );
  const quota = ['5h', 'weekly'].map((key, i) => {
    const b = windows.find((row) => row?.window === key && nonnegative(row.remainingFraction));
    if (!b) return null;
    const expired = nonnegative(b.resetTime) && b.resetTime <= now;
    const value = expired || stale ? null : percent(b.remainingFraction);
    return {
      value,
      label: value === null ? '—' : value + '%',
      title: i ? '每周' : '5 小时',
      reset: stale && !expired ? '读数已过期，等待刷新' : remainingTime(b.resetTime),
    };
  });
  return { context, cache, speed, quota };
}
function recordSpeed(samples, speed) {
  if (speed.tps !== null && speed.turn != null) {
    const previous = samples.find((sample) => sample.turn === speed.turn);
    if (previous) previous.value = speed.tps;
    else samples.push({ turn: speed.turn, value: speed.tps });
    if (samples.length > 12) samples.shift();
  }
  const rates = samples.map((sample) => sample.value);
  if (rates.length < 2) return null;
  const high = Math.max(...rates),
    low = Math.min(...rates);
  const line = (x, y, width, height) => {
    const points = rates.map((rate, i) => [
      x + (width * i) / (rates.length - 1),
      y + height * (high === low ? 0.5 : (high - rate) / (high - low)),
    ]);
    let d = 'M' + points[0][0] + ' ' + points[0][1];
    for (let i = 1; i < points.length; i++) {
      const [sx, sy] = points[i - 1],
        [ex, ey] = points[i];
      if (width < 50) d += ' L' + ex.toFixed(2) + ' ' + ey.toFixed(2);
      else {
        const mid = ((sx + ex) / 2).toFixed(2);
        d +=
          ' C' +
          mid +
          ' ' +
          sy.toFixed(2) +
          ' ' +
          mid +
          ' ' +
          ey.toFixed(2) +
          ' ' +
          ex.toFixed(2) +
          ' ' +
          ey.toFixed(2);
      }
    }
    return { d, end: points.at(-1)[1] };
  };
  return { large: line(1, 5, 247, 33), small: line(1, 3, 29, 11), count: rates.length };
}
function paint(strip, data, options, template, measure, recordSpeed) {
  if (!strip?.isConnected || !data) return;
  const doc = strip.ownerDocument;
  const win = doc.defaultView;
  let state = strip._glanceState;
  if (!state || !state.app.isConnected) {
    state?.dispose();
    const app = doc.createElement('div');
    app.id = 'codex-glance';
    app.lang = 'zh-CN';
    // Immutable markup only. All incoming values are assigned via textContent
    // or validated numeric SVG/CSS properties below.
    app.innerHTML = template;
    const q = (sel) => app.querySelector(sel);
    const stage = q('.cg-stage'),
      pop = q('.cg-pop'),
      pin = q('.cg-pin');
    const buttons = [...app.querySelectorAll('[data-show]')];
    const panes = [...app.querySelectorAll('[data-pane]')];
    const titles = {
      cache: '缓存命中率',
      context: '上下文占用',
      speed: '生成速度',
      quota: '剩余额度',
    };
    const signalGroup = new win.AbortController();
    const listen = (el, type, fn, more = {}) =>
      el.addEventListener(type, fn, { ...more, signal: signalGroup.signal });
    let active = null,
      pinned = false,
      closeTimer = 0;
    const host = strip.getRootNode().host;
    const field = host?.closest('[data-composer-rows]') || strip.closest('[data-composer-rows]');
    const rightGroup = () => field?.querySelector('[data-composer-trailing-controls]');
    const trailing = rightGroup();
    const leading = host?.previousElementSibling;
    // Only resize Glance. A display:contents wrapper has no box, so include
    // the buttons themselves, even if the layout has moved past the right edge.
    const hud = q('.cg-hud');
    const tiers = ['full', 'snug', 'slim', 'focus', 'basic', 'icons', 'dot', 'none'];
    let fitStamp;
    const fit = () => {
      const trailing = rightGroup(),
        leading = host?.previousElementSibling;
      if (!leading || !trailing || !field || !host.isConnected) return;
      const left = leading.getBoundingClientRect();
      const end =
        field.getBoundingClientRect().right -
        (parseFloat(win.getComputedStyle(field).paddingRight) || 0);
      const boxes = [trailing, ...trailing.querySelectorAll('button,[role="button"]')]
        .map((el) => el.getBoundingClientRect())
        .filter((b) => b.width && b.height && b.bottom > left.top && b.top < left.bottom);
      if (!left.width || !boxes.length) return;
      const first = Math.min(...boxes.map((b) => b.left));
      const last = Math.max(...boxes.map((b) => b.right));
      // Leave room for the two 6px strip margins and native focus rings.
      const room = Math.floor(first - Math.max(0, last - end) - left.right - 16);
      const stamp = [
        room,
        stage.dataset.look,
        hud.textContent,
        strip.className,
        ...Array.from(hud.querySelectorAll('[hidden]'), (el) => el.getAttribute('class')),
      ].join('|');
      if (stamp === fitStamp && hud.getBoundingClientRect().width <= Math.max(0, room)) return;
      fitStamp = stamp;
      // Reserve wide spacing for an open footer. Confirm the actual text width
      // with the current typeface, digits and language before discarding data.
      let i =
        room >= 420
          ? 0
          : room >= 300
            ? 1
            : room >= 225
              ? 2
              : room >= 170
                ? 3
                : room >= 120
                  ? 4
                  : room >= 54
                    ? 5
                    : room >= 22
                      ? 6
                      : 7;
      do {
        const tier = tiers[i++];
        if (stage.dataset.fit !== tier) stage.dataset.fit = tier;
        if (hud.getBoundingClientRect().width <= room) break;
      } while (i < tiers.length);
    };
    const place = () => {
      if (!active || !app.isConnected) return;
      const button = buttons.find((b) => b.dataset.show === active);
      const anchor = button.getBoundingClientRect();
      if (!anchor.width || !anchor.height) {
        close();
        return;
      }
      const ceiling = field?.getBoundingClientRect().top;
      const top =
        Number.isFinite(ceiling) && ceiling > pop.offsetHeight + 28
          ? Math.min(anchor.top, ceiling)
          : anchor.top;
      const center = anchor.left + anchor.width / 2;
      const left = Math.max(
        8,
        Math.min(center - pop.offsetWidth / 2, win.innerWidth - pop.offsetWidth - 8),
      );
      const above = top >= pop.offsetHeight + 18;
      pop.style.left = Math.round(left) + 'px';
      pop.style.top =
        Math.round(
          above
            ? top - pop.offsetHeight - 17
            : Math.min(anchor.bottom + 13, Math.max(6, win.innerHeight - pop.offsetHeight - 6)),
        ) + 'px';
      pop.style.setProperty(
        '--cg-anchor',
        Math.max(17, Math.min(pop.offsetWidth - 17, center - left)) + 'px',
      );
      pop.toggleAttribute('data-below', !above);
    };
    const refresh = () => {
      win.clearTimeout(closeTimer);
      for (const b of buttons) b.setAttribute('aria-expanded', String(active === b.dataset.show));
      if (!active) {
        if (pop.matches(':popover-open')) pop.hidePopover();
        pop.hidden = true;
        return;
      }
      for (const pane of panes) pane.hidden = pane.dataset.pane !== active;
      q('h3').textContent = titles[active];
      pop.setAttribute('aria-label', titles[active]);
      pin.setAttribute('aria-pressed', String(pinned));
      pin.setAttribute('aria-label', pinned ? '取消固定面板' : '固定面板');
      pop.hidden = false;
      if (pop.showPopover && !pop.matches(':popover-open')) pop.showPopover();
      place();
    };
    let waitForMove = false;
    const close = () => {
      active = null;
      pinned = false;
      refresh();
    };
    const later = (e) => {
      if (pinned || e.pointerType === 'touch') return;
      win.clearTimeout(closeTimer);
      closeTimer = win.setTimeout(close, 350);
    };
    pop.setAttribute('popover', 'manual');
    for (const b of buttons) {
      const key = b.dataset.show;
      b.setAttribute('aria-controls', 'glance-details');
      const hover = (e) => {
        win.clearTimeout(closeTimer);
        if (!pinned && e.pointerType !== 'touch' && active !== key) {
          active = key;
          refresh();
        }
      };
      // Shrinking numbers can shift a different button under a stationary
      // pointer on thread changes. Re-open only after a deliberate move.
      listen(b, 'pointerenter', (e) => {
        if (!waitForMove) hover(e);
      });
      listen(b, 'pointermove', (e) => {
        if (!waitForMove) return;
        waitForMove = false;
        hover(e);
      });
      listen(b, 'pointerleave', later);
      listen(b, 'click', (e) => {
        e.stopPropagation();
        if (active === key && pinned) {
          close();
          return;
        }
        active = key;
        pinned = true;
        refresh();
      });
    }
    listen(pop, 'pointerenter', () => win.clearTimeout(closeTimer));
    listen(pop, 'pointerleave', later);
    listen(pin, 'click', () => {
      pinned = !pinned;
      refresh();
    });
    listen(
      doc,
      'pointerdown',
      (e) => {
        if (active && !e.composedPath().includes(app)) close();
      },
      { capture: true },
    );
    listen(doc, 'keydown', (e) => {
      if (active && e.key === 'Escape') {
        if (pop.contains(app.getRootNode().activeElement))
          buttons.find((b) => b.dataset.show === active)?.focus();
        close();
      }
    });
    const resize = () => {
      fit();
      place();
    };
    listen(win, 'resize', resize);
    listen(doc, 'scroll', place, { capture: true, passive: true });
    let frameId;
    const ro = new win.ResizeObserver(() => {
      if (!frameId)
        frameId = win.requestAnimationFrame(() => {
          frameId = 0;
          resize();
        });
    });
    for (const el of [
      app,
      pop,
      field,
      leading,
      trailing,
      ...(trailing?.querySelectorAll('button,[role="button"]') || []),
    ]) {
      if (el) ro.observe(el);
    }
    const dispose = () => {
      close();
      win.clearTimeout(closeTimer);
      signalGroup.abort();
      ro.disconnect();
      if (frameId) win.cancelAnimationFrame(frameId);
      app.remove();
      if (strip._glanceState?.app === app) delete strip._glanceState;
    };
    state = strip._glanceState = {
      app,
      q,
      stage,
      pop,
      resize,
      dispose,
      close,
      resetHover() {
        waitForMove = true;
        close();
      },
      history: [],
      identity: null,
    };
    strip.append(app);
  }

  const { app, q, stage } = state;
  const identity = JSON.stringify([data.conversationId, data.model]);
  if (identity !== state.identity) {
    state.history = [];
    if (state.identity !== null) state.resetHover();
    state.identity = identity;
  }
  const look = options.look === 'line' ? 'line' : 'glow';
  if (stage.dataset.look !== look) stage.dataset.look = look;
  if (typeof options.dark === 'boolean') app.style.colorScheme = options.dark ? 'dark' : 'light';
  const { context, cache, speed, quota } = measure(data);
  const txt = (parent, sel, value) => {
    const el = parent.querySelector(sel);
    if (el.textContent !== String(value)) el.textContent = String(value);
  };
  const metric = (panel, number) => {
    const el = q(panel + ' [data-number]');
    el.toggleAttribute('data-empty', number === null);
    if (el.textContent !== String(number ?? '—')) el.textContent = number ?? '—';
  };
  const contextButton = q('.cg-context');
  txt(contextButton, '[data-number]', context.label);
  contextButton.setAttribute('aria-label', '上下文已用 ' + context.label);
  contextButton.toggleAttribute('data-warning', context.used !== null && context.used >= 90);
  q('.cg-gauge circle:nth-child(2)').setAttribute('stroke-dasharray', (context.used ?? 0) + ' 100');
  metric('.cg-window', context.used);
  txt(app, '.cg-window .cg-pair>span', context.summary);
  context.parts.forEach(({ width, label }, i) => {
    const el = q('.cg-usage').children[i];
    el.style.width = width + '%';
    el.hidden = !width;
    q('.cg-key').children[i].textContent = label;
  });
  txt(app, '.cg-window .cg-info span:first-child b', cache.label);
  txt(app, '.cg-window .cg-info span:last-child b', context.compactions);

  const cacheButton = q('.cg-cache');
  cacheButton.hidden = options.showCache === false;
  cacheButton.setAttribute('aria-label', '缓存命中率 ' + cache.label);
  txt(cacheButton, '[data-number]', cache.label);
  cacheButton.querySelector('[data-number]').classList.toggle('cg-missing', cache.rate === null);
  metric('.cg-cache-view', cache.rate === null ? null : cache.rate.toFixed(1));
  q('.cg-cache-meter i').style.width = (cache.rate ?? 0) + '%';
  txt(app, '[data-hit]', cache.hit);
  txt(app, '[data-miss]', cache.miss);
  txt(app, '[data-total]', cache.total);

  txt(app, '.cg-speed [data-number]', speed.label);
  txt(app, '.cg-rate [data-number]', speed.label);
  q('.cg-speed').setAttribute(
    'aria-label',
    speed.tps === null ? '暂无速度读数' : '每秒 ' + speed.label + ' 个 token',
  );
  txt(app, '.cg-rate .cg-info span:first-child b', speed.ttft);
  txt(app, '.cg-rate .cg-info span:last-child b', speed.output);
  // A newly opened chat can already have completed turns. Rebuild from its
  // bounded, numeric-only history and fold in the live sample once.
  if (Array.isArray(data.recent))
    state.history = data.recent
      .slice(-12)
      .filter((v) => Number.isFinite(v?.turn) && Number.isFinite(v.value) && v.value >= 0)
      .map(({ turn, value }) => ({ turn, value }));
  const history = recordSpeed(state.history, speed);
  const draw = (svg, line) => {
    svg.style.visibility = line ? 'visible' : 'hidden';
    if (!line) return;
    svg.querySelector('path:not(.cg-area)').setAttribute('d', line.d);
    svg.querySelector('circle').setAttribute('cy', line.end);
    svg.querySelector('.cg-area')?.setAttribute('d', line.d + ' V46 H1Z');
  };
  draw(q('.cg-trend'), history?.large);
  draw(q('.cg-spark'), history?.small);
  q('.cg-spark').toggleAttribute('hidden', !history);
  const caption = history ? '最近 ' + history.count + ' 轮' : '等待更多轮次';
  txt(app, '.cg-rate .cg-pair>span', caption);
  q('.cg-trend').setAttribute('aria-label', caption);

  const quotaLabels = [];
  quota.forEach((reading, i) => {
    const cls = i ? '.cg-q2' : '.cg-q1';
    const item = q('.cg-quota ' + cls),
      row = q('.cg-account ' + cls);
    item.hidden = row.hidden = !reading;
    if (!reading) return;
    const { value, label, title, reset } = reading;
    quotaLabels.push(title + ' ' + label);
    for (const el of [item, row]) {
      el.style.setProperty('--cg-length', (value ?? 0) + '%');
      el.toggleAttribute('data-warning', value !== null && value <= 10);
    }
    txt(item, '[data-number]', label);
    metric('.cg-account ' + cls, value);
    row
      .querySelector('svg>circle:nth-child(2)')
      .setAttribute('stroke-dasharray', (value ?? 0) + ' 100');
    txt(row, 'small', reset);
  });
  q('.cg-quota').hidden = q('.cg-rule').hidden = !quotaLabels.length;
  q('.cg-quota').setAttribute('aria-label', '剩余额度，' + quotaLabels.join('，'));
  state.resize();
  return state;
}
const template = `<style>
#codex-glance .cg-stage {
  --cg-accent: light-dark(#097661, #80dfc1);
  --cg-violet: light-dark(#6154c2, #b6adff);
  --cg-blue: light-dark(#3569ab, #84bafb);
  --cg-fg: light-dark(#202126, #f2f3f5);
  --cg-text: light-dark(#44474d, #d1d4dc);
  --cg-mute: light-dark(#656972, #9ea3af);
  --cg-ghost: light-dark(#e7e9ed, #383c45);
  --cg-card: light-dark(#fff, #212329);
  --cg-sel: light-dark(#eff2f4, #30343c);
  --cg-line: light-dark(#eaebee, #33363d);
  --cg-top: light-dark(#eceef1, #41444c);
  --cg-drop: light-dark(#242b3512, #00000045);
  --cg-spacing: 8px;
  --cg-type: 13px;
  --cg-font:
    'Inter', 'SF Pro Text', 'Segoe UI Variable Text', 'Segoe UI', 'Noto Sans SC', 'PingFang SC',
    'Microsoft YaHei', sans-serif;
  font: 400 14px/1.4 var(--cg-font);
  color: var(--cg-fg);
  font-variant-numeric: tabular-nums;
  text-align: left;
  -webkit-font-smoothing: antialiased;
  position: relative;
  box-sizing: border-box;
  width: auto;
}
#codex-glance .cg-stage:not([hidden]) {
  display: flex;
  align-items: center;
  justify-content: center;
}
#codex-glance .cg-stage * {
  box-sizing: border-box;
}
#codex-glance .cg-stage [hidden],
#codex-glance .cg-stage[hidden] {
  display: none !important;
}
#codex-glance .cg-stage svg {
  display: block;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.65;
  stroke-linecap: round;
  stroke-linejoin: round;
  overflow: visible;
}
#codex-glance .cg-stage button {
  appearance: none;
  background: transparent;
  border: 0;
  border-radius: 8px;
  display: inline-flex;
  flex: none;
  padding: 0;
  align-items: center;
  justify-content: center;
  position: relative;
  color: inherit;
  font: inherit;
  letter-spacing: inherit;
  line-height: 1.2;
  font-variant-numeric: inherit;
  transition:
    background-color 0.14s ease,
    color 0.1s ease;
  user-select: none;
}
#codex-glance .cg-stage button:hover,
#codex-glance .cg-stage button:focus-visible,
#codex-glance .cg-stage .cg-action[aria-expanded='true'] {
  background: var(--cg-sel);
  color: var(--cg-fg);
}
#codex-glance .cg-hud {
  display: flex;
  align-items: center;
  white-space: nowrap;
  gap: 1px;
  font-size: var(--cg-type);
  color: var(--cg-text);
  font-weight: 500;
  letter-spacing: -0.1px;
}
#codex-glance .cg-stage .cg-action {
  gap: 6px;
  min-height: 29px;
  padding: 0 var(--cg-spacing);
}
#codex-glance .cg-stage .cg-gauge .cg-track {
  stroke: light-dark(#d3d5e0, #575764);
}
#codex-glance .cg-gauge {
  color: var(--cg-violet);
  stroke-width: 2.25 !important;
}
#codex-glance .cg-stage .cg-track {
  stroke: var(--cg-ghost);
}
#codex-glance .cg-spark {
  color: var(--cg-accent);
  stroke-width: 1.55 !important;
}
#codex-glance .cg-unit {
  font-size: 0.93em;
  color: var(--cg-mute);
  font-weight: 400;
}
#codex-glance .cg-rule {
  height: 13px;
  width: 1px;
  background: light-dark(#d5d6db, #55565b);
  margin: 0 5px;
}
#codex-glance .cg-stage .cg-quota {
  gap: calc(var(--cg-spacing) + 6px);
}
#codex-glance .cg-quota > span {
  gap: 6px;
}
#codex-glance .cg-q1 {
  --cg-tint: var(--cg-accent);
  --cg-length: 0%;
}
#codex-glance .cg-q2 {
  --cg-tint: var(--cg-violet);
  --cg-length: 0%;
}
#codex-glance .cg-quota svg {
  color: var(--cg-tint);
}
#codex-glance .cg-smallbar,
#codex-glance .cg-widebar,
#codex-glance .cg-abbr {
  display: none;
}
#codex-glance .cg-pop {
  z-index: 3;
  background: var(--cg-card);
  border: 1px solid var(--cg-top);
  border-radius: 17px;
  padding: 13px 17px 16px;
  box-shadow:
    0 15px 44px -6px var(--cg-drop),
    0 3px 8px -3px var(--cg-drop);
  transform-origin: var(--cg-anchor, 50%) bottom;
}
#codex-glance .cg-pop:before {
  content: '';
  position: absolute;
  width: 12px;
  height: 12px;
  background: var(--cg-card);
  transform: rotate(45deg);
  bottom: -7px;
  left: calc(var(--cg-anchor, 50%) - 6px);
  border-bottom: 1px solid var(--cg-top);
  border-right: 1px solid var(--cg-top);
  border-radius: 0 0 2px 0;
}
#codex-glance .cg-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 24px;
  margin: 0 0 12px;
}
#codex-glance .cg-heading h3 {
  font: 560 14px/1.4 var(--cg-font);
  letter-spacing: 0.15px;
  margin: 0;
  color: var(--cg-fg);
}
#codex-glance .cg-heading .cg-pin {
  width: 26px;
  height: 26px;
  color: var(--cg-mute);
  margin-right: -5px;
}
#codex-glance .cg-heading .cg-pin[aria-pressed='true'] {
  color: var(--cg-accent);
  background: color-mix(in srgb, var(--cg-accent) 13%, transparent);
}
#codex-glance .cg-pin[aria-pressed='true'] svg {
  fill: currentColor;
}
#codex-glance .cg-row {
  display: flex;
  align-items: center;
  gap: 13px;
  padding: 0 0 13px;
}
#codex-glance .cg-row + .cg-row {
  border-top: 1px solid var(--cg-line);
  padding: 13px 0 1px;
}
#codex-glance .cg-row > svg {
  color: var(--cg-tint);
  stroke-width: 2.85;
}
#codex-glance .cg-meta {
  color: var(--cg-text);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
}
#codex-glance .cg-meta small {
  display: block;
  margin-top: 2px;
  white-space: nowrap;
  color: var(--cg-mute);
  font-size: 12px;
  font-weight: 400;
}
#codex-glance .cg-value {
  display: inline-flex;
  align-items: baseline;
  color: var(--cg-fg);
  margin-left: auto;
  letter-spacing: -0.65px;
  font-size: 24px;
  font-weight: 500;
  line-height: 1.22;
}
#codex-glance .cg-value span {
  color: var(--cg-mute);
  font-size: 15px;
  font-weight: 400;
  margin-left: 2px;
  letter-spacing: 0;
}
#codex-glance .cg-pair,
#codex-glance .cg-info {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
  color: var(--cg-mute);
  font-size: 12px;
}
#codex-glance .cg-pair .cg-value {
  margin-left: 0;
  font-size: 25px;
}
#codex-glance .cg-pair .cg-value span {
  font-size: 14px;
}
#codex-glance .cg-info {
  border-top: 1px solid var(--cg-line);
  padding-top: 11px;
}
#codex-glance .cg-info b {
  font-weight: 500;
  color: var(--cg-text);
  margin-left: 2px;
}
#codex-glance .cg-usage {
  display: flex;
  gap: 0;
  border-radius: 3px;
  overflow: hidden;
  height: 6px;
  margin: 13px 0;
  background: var(--cg-ghost);
}
#codex-glance .cg-usage i {
  height: 100%;
  border-radius: 1px;
}
#codex-glance .cg-usage i:nth-child(1) {
  width: 0;
  background: var(--cg-violet);
}
#codex-glance .cg-usage i:nth-child(2) {
  width: 0;
  background: var(--cg-accent);
}
#codex-glance .cg-usage i:nth-child(3) {
  width: 0;
  background: var(--cg-blue);
}
#codex-glance .cg-key {
  display: flex;
  justify-content: space-between;
  color: var(--cg-mute);
  gap: 3px;
  font-size: 11.5px;
  margin-bottom: 16px;
}
#codex-glance .cg-key > span {
  display: flex;
  gap: 4px;
  align-items: center;
  white-space: nowrap;
}
#codex-glance .cg-key > span:before {
  display: block;
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--cg-violet);
}
#codex-glance .cg-key > span:nth-child(2):before {
  background: var(--cg-accent);
}
#codex-glance .cg-key > span:nth-child(3):before {
  background: var(--cg-blue);
}
#codex-glance .cg-trend {
  width: 100%;
  height: 45px;
  margin: 7px 0 9px;
  color: var(--cg-accent);
}
#codex-glance [data-look='line'] .cg-hud {
  margin-left: auto;
}
#codex-glance [data-look='line'] .cg-quota svg,
#codex-glance [data-look='line'] .cg-row > svg {
  display: none;
}
#codex-glance [data-look='line'] .cg-abbr {
  display: inline;
  color: var(--cg-mute);
  font-size: 0.92em;
}
#codex-glance [data-look='line'] .cg-smallbar,
#codex-glance [data-look='line'] .cg-widebar {
  display: block;
  width: 30px;
  height: 4px;
  border-radius: 9px;
  background: var(--cg-ghost);
}
#codex-glance .cg-smallbar:before,
#codex-glance .cg-widebar:before {
  content: '';
  display: block;
  height: 100%;
  width: var(--cg-length);
  background: var(--cg-tint);
  border-radius: 9px;
}
#codex-glance [data-look='line'] .cg-row {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 9px;
  padding: 0;
}
#codex-glance [data-look='line'] .cg-row + .cg-row {
  border: 0;
  margin-top: 15px;
}
#codex-glance [data-look='line'] .cg-meta {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
#codex-glance [data-look='line'] .cg-meta small {
  font-size: 11.5px;
}
#codex-glance [data-look='line'] .cg-value {
  font-size: 17px;
  letter-spacing: 0;
}
#codex-glance [data-look='line'] .cg-value span {
  font-size: 13px;
}
#codex-glance [data-look='line'] .cg-widebar {
  grid-column: 1/-1;
  width: 100%;
  height: 5px;
}
#codex-glance [data-look='line'] .cg-account {
  padding-block: 2px 4px;
}
#codex-glance {
  display: inline-flex;
  flex: none;
  position: relative;
  align-items: center;
  min-width: 0;
  isolation: isolate;
}
#codex-glance .cg-stage button {
  cursor: pointer;
}
#codex-glance .cg-stage button:focus-visible {
  outline: 2px solid var(--cg-blue);
  outline-offset: 1px;
}
#codex-glance .cg-stage .cg-pop {
  position: fixed;
  inset: auto;
  margin: 0;
  overflow: visible;
  width: min(284px, calc(100vw - 16px));
  max-width: none;
  max-height: none;
  color: var(--cg-fg);
  font: inherit;
  word-break: normal;
  white-space: normal;
}
#codex-glance .cg-stage .cg-pop::backdrop {
  background: transparent;
  pointer-events: none;
}
#codex-glance .cg-pop[data-below]:before {
  bottom: auto;
  top: -7px;
  transform: rotate(225deg);
}
#codex-glance .cg-gauge circle[stroke-dasharray='0 100'],
#codex-glance .cg-row svg > circle[stroke-dasharray='0 100'] {
  visibility: hidden;
}
#codex-glance [data-warning] {
  --cg-tint: light-dark(#a54713, #f6ad76);
}
#codex-glance [data-warning] .cg-gauge {
  color: var(--cg-tint);
}
#codex-glance [hidden] + .cg-row {
  border-top: 0;
  margin-top: 0;
  padding-top: 0;
}
#codex-glance .cg-account .cg-row:not([hidden]):has(+ .cg-row[hidden]) {
  padding-bottom: 0;
}
#codex-glance .cg-context > span,
#codex-glance .cg-speed > span {
  white-space: nowrap;
}
#codex-glance .cg-stage .cg-quota > span {
  display: inline-flex;
  align-items: center;
  white-space: nowrap;
  flex-wrap: nowrap;
}
#codex-glance .cg-unit {
  margin-left: 3px;
}
#codex-glance .cg-pop .cg-value span[data-number] {
  font: inherit;
  color: inherit;
  letter-spacing: inherit;
  margin: 0;
}
#codex-glance .cg-cache svg {
  color: var(--cg-blue);
  stroke-width: 1.6;
}
#codex-glance .cg-cache-meter {
  height: 5px;
  border-radius: 5px;
  overflow: hidden;
  background: var(--cg-ghost);
  margin: 12px 0 13px;
}
#codex-glance .cg-cache-meter i {
  display: block;
  height: 100%;
  background: var(--cg-blue);
  border-radius: inherit;
  width: 0;
}
#codex-glance .cg-cache-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--cg-text);
  margin: 8px 0;
}
#codex-glance .cg-cache-row span {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}
#codex-glance .cg-cache-row span:before {
  content: '';
  width: 6px;
  height: 6px;
  background: var(--cg-blue);
  border-radius: 50%;
}
#codex-glance .cg-cache-row + .cg-cache-row span:before {
  background: var(--cg-mute);
}
#codex-glance .cg-cache-row b {
  font-weight: 500;
}
#codex-glance .cg-cache-row b,
#codex-glance .cg-cache-view .cg-info b {
  font-variant-numeric: tabular-nums;
}
#codex-glance .cg-rate .cg-value span:last-child {
  margin-left: 5px;
}
#codex-glance .cg-cache-view .cg-info {
  margin-top: 11px;
}
#codex-glance .cg-pane .cg-value [data-number][data-empty] + span {
  display: none;
}
#codex-glance .cg-cache .cg-missing {
  color: var(--cg-mute);
}
#codex-glance .cg-usage i + i {
  box-shadow: inset 1px 0 var(--cg-card);
}
/* Space comes from actual composer controls, independent of the viewport. */
#codex-glance .cg-stage[data-fit]:not([data-fit='full']) {
  --cg-spacing: 5px;
  --cg-type: 12.5px;
}
#codex-glance [data-fit]:not([data-fit='full']) .cg-action:not(.cg-quota),
#codex-glance [data-fit]:not([data-fit='full']) .cg-quota > span {
  gap: 4px;
}
#codex-glance [data-fit]:not([data-fit='full']) .cg-spark {
  width: 25px;
}
#codex-glance [data-fit]:not([data-fit='full']) .cg-smallbar {
  max-width: 16px;
}
#codex-glance [data-fit]:not([data-fit='full']) .cg-rule {
  margin: 0 2px;
}
#codex-glance .cg-stage[data-fit]:not([data-fit='full'], [data-fit='snug']) {
  --cg-spacing: 3px;
  --cg-type: 12px;
}
#codex-glance
  [data-fit]:not([data-fit='full'], [data-fit='snug'])
  :is(.cg-smallbar, .cg-spark, .cg-rule),
#codex-glance
  :is([data-fit='focus'], [data-fit='basic'], [data-fit='icons'], [data-fit='dot'])
  .cg-speed,
#codex-glance :is([data-fit='basic'], [data-fit='icons'], [data-fit='dot']) .cg-cache,
#codex-glance :is([data-fit='icons'], [data-fit='dot']) .cg-hud [data-number],
#codex-glance [data-fit='dot'] .cg-quota,
#codex-glance [data-fit='none'] .cg-hud {
  display: none;
}
#codex-glance .cg-stage[data-fit='icons'] .cg-context > span,
#codex-glance .cg-stage[data-fit='dot'] .cg-context > span {
  display: none;
}
#glance-strip:has([data-fit='none']) {
  margin-inline: 0;
}
@media (prefers-reduced-motion: reduce) {
  #codex-glance .cg-stage button {
    transition: none;
  }
}
</style>
<div class="cg-stage">
  <div class="cg-hud" role="group" aria-label="用量与速度">
    <button type="button" class="cg-action cg-context" data-show="context" aria-expanded="false">
      <svg width="16" height="16" class="cg-gauge" viewBox="0 0 18 18" aria-hidden="true">
        <circle cx="9" cy="9" r="6.6" pathLength="100" class="cg-track"></circle>
        <circle
          cx="9"
          cy="9"
          r="6.6"
          pathLength="100"
          stroke-dasharray="0 100"
          transform="rotate(-90 9 9)"
        ></circle>
      </svg>
      <span><span data-number=""></span></span>
    </button>
    <button type="button" class="cg-action cg-cache" data-show="cache" aria-expanded="false">
      <svg width="15" height="16" viewBox="0 0 20 20" aria-hidden="true">
        <ellipse cx="10" cy="4.6" rx="7" ry="2.8" />
        <path
          d="M3 4.6v10.8c0 1.55 3.14 2.8 7 2.8s7-1.25 7-2.8V4.6M3 10c0 1.55 3.14 2.8 7 2.8s7-1.25 7-2.8"
        />
      </svg>
      <span data-number></span>
    </button>
    <button type="button" class="cg-action cg-speed" data-show="speed" aria-expanded="false">
      <svg class="cg-spark" width="32" height="17" viewBox="0 0 32 17" aria-hidden="true">
        <path></path>
        <circle cx="30" cy="3.7" r="1.55" fill="currentColor" stroke="none"></circle>
      </svg>
      <span>
        <span data-number=""></span>
        <span class="cg-unit">tok/s</span>
      </span>
    </button>
    <span class="cg-rule" aria-hidden="true"></span>
    <button type="button" class="cg-action cg-quota" data-show="quota" aria-expanded="false">
      <span class="cg-q1">
        <svg width="15" height="15" viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r="8"></circle>
          <path d="M10 5.6v4.7l3 1.9"></path>
        </svg>
        <span class="cg-abbr">5h</span>
        <span class="cg-smallbar"></span>
        <span><span data-number=""></span></span>
      </span>
      <span class="cg-q2">
        <svg width="15" height="15" viewBox="0 0 20 20" aria-hidden="true">
          <rect x="2.4" y="3.8" width="15.2" height="13.8" rx="2.65"></rect>
          <path d="M6.3 2.1v3.5m7.4-3.5v3.5M2.5 8.1h15"></path>
        </svg>
        <span class="cg-abbr">7d</span>
        <span class="cg-smallbar"></span>
        <span><span data-number=""></span></span>
      </span>
    </button>
  </div>
  <div class="cg-pop" hidden="" role="region" aria-label="用量详情" id="glance-details">
    <header class="cg-heading">
      <h3>剩余额度</h3>
      <button type="button" class="cg-pin" aria-label="固定面板" aria-pressed="false">
        <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="m13.4 3 7.6 7.6M14.8 4.4l-6 4.1-3.4-.1L4 9.8 14.2 20l1.4-1.4-.1-3.4 4.1-6M9 15l-6.5 6.5"
          ></path>
        </svg>
      </button>
    </header>
    <div class="cg-pane cg-account" data-pane="quota">
      <div class="cg-row cg-q1">
        <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true">
          <circle class="cg-track" cx="20" cy="20" r="17.6"></circle>
          <circle
            cx="20"
            cy="20"
            r="17.6"
            pathLength="100"
            stroke-dasharray="0 100"
            transform="rotate(-90 20 20)"
          ></circle>
          <g transform="translate(11.1 11.1) scale(.89)" stroke-width="1.65">
            <circle cx="10" cy="10" r="8"></circle>
            <path d="M10 5.6v4.7l3 1.9"></path>
          </g>
        </svg>
        <div class="cg-meta">
          <div>5 小时</div>
          <small>—</small>
        </div>
        <div class="cg-value">
          <span data-number=""></span>
          <span>%</span>
        </div>
        <div class="cg-widebar"></div>
      </div>
      <div class="cg-row cg-q2">
        <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true">
          <circle class="cg-track" cx="20" cy="20" r="17.6"></circle>
          <circle
            cx="20"
            cy="20"
            r="17.6"
            pathLength="100"
            stroke-dasharray="0 100"
            transform="rotate(-90 20 20)"
          ></circle>
          <g transform="translate(11.1 11) scale(.89)" stroke-width="1.65">
            <rect x="2.4" y="3.8" width="15.2" height="13.8" rx="2.65"></rect>
            <path d="M6.3 2.1v3.5m7.4-3.5v3.5M2.5 8.1h15"></path>
          </g>
        </svg>
        <div class="cg-meta">
          <div>每周</div>
          <small>—</small>
        </div>
        <div class="cg-value">
          <span data-number=""></span>
          <span>%</span>
        </div>
        <div class="cg-widebar"></div>
      </div>
    </div>
    <div class="cg-pane cg-window" data-pane="context" hidden="">
      <div class="cg-pair">
        <div class="cg-value">
          <span data-number=""></span>
          <span>%</span>
        </div>
        <span>—</span>
      </div>
      <div class="cg-usage" aria-hidden="true">
        <i></i>
        <i></i>
        <i></i>
      </div>
      <div class="cg-key">
        <span>—</span>
        <span>—</span>
        <span>—</span>
      </div>
      <div class="cg-info">
        <span>
          缓存命中率
          <b>—</b>
        </span>
        <span>
          压缩
          <b>—</b>
        </span>
      </div>
    </div>
    <div class="cg-pane cg-cache-view" data-pane="cache" hidden>
      <div class="cg-pair">
        <div class="cg-value">
          <span data-number></span>
          <span>%</span>
        </div>
        <span>最近一次请求</span>
      </div>
      <div class="cg-cache-meter" aria-hidden="true"><i></i></div>
      <div class="cg-cache-row">
        <span>缓存命中</span>
        <b data-hit>—</b>
      </div>
      <div class="cg-cache-row">
        <span>未命中</span>
        <b data-miss>—</b>
      </div>
      <div class="cg-info">
        <span>输入总量</span>
        <b data-total>—</b>
      </div>
    </div>
    <div class="cg-pane cg-rate" data-pane="speed" hidden="">
      <div class="cg-pair">
        <div class="cg-value">
          <span data-number=""></span>
          <span>tok/s</span>
        </div>
        <span>—</span>
      </div>
      <svg class="cg-trend" viewBox="0 0 252 46" preserveAspectRatio="none" role="img">
        <defs>
          <linearGradient x1="0" y1="0" x2="0" y2="1" id="glance-gradient">
            <stop offset="0" stop-color="currentColor" stop-opacity=".22"></stop>
            <stop offset="1" stop-color="currentColor" stop-opacity="0"></stop>
          </linearGradient>
        </defs>
        <path class="cg-area" stroke="none" fill="url(#glance-gradient)"></path>
        <path stroke-width="1.7"></path>
        <circle cx="248" cy="5" r="2.8" fill="currentColor" stroke="none"></circle>
      </svg>
      <div class="cg-info">
        <span>
          首字延迟
          <b>—</b>
        </span>
        <span>
          本轮输出
          <b>—</b>
        </span>
      </div>
    </div>
  </div>
</div>`;
return paint(strip, data, options, template, measure, recordSpeed);
}
function quotaGroups(limits) {
  const buckets = [];
  if (!limits || (limits.limit_id && limits.limit_id !== 'codex')) return [];
  for (const key of ['primary', 'secondary']) {
    const item = limits[key] ?? limits[key + '_window'];
    const minutes = item?.window_minutes ?? item?.limit_window_seconds / 60;
    const kind = minutes === 300 ? '5h' : minutes === 10080 ? 'weekly' : null;
    const used = item?.used_percent;
    if (
      !kind ||
      !Number.isFinite(used) ||
      used < 0 ||
      used > 100 ||
      buckets.some((b) => b.window === kind)
    )
      continue;
    const reset = item.resets_at ?? item.reset_at;
    buckets.push({
      window: kind,
      remainingFraction: 1 - used / 100,
      resetTime: Number.isFinite(reset) && reset > 0 ? reset * 1000 : null,
    });
  }
  return buckets.length ? [{ buckets }] : [];
}
function mountGlance(doc, renderGlance, quotaGroups, look = 'glow') {
  const win = doc.defaultView;
  const slots = new Map();
  const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const asId = (value) =>
    typeof value === 'string' && idPattern.test(value) ? value.toLowerCase() : '';
  let lastBeat = Date.now(),
    frame = 0,
    stopped = false;
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    return !!(
      r.width &&
      r.height &&
      r.right > 0 &&
      r.bottom > 0 &&
      r.left < win.innerWidth &&
      r.top < win.innerHeight &&
      win.getComputedStyle(el).visibility === 'visible'
    );
  };
  // Resolve only the committed React branch. During a navigation, its alternate
  // can still contain the previous thread or a different account's limits.
  function currentFiber(node, field) {
    for (let el = node; el; el = el.parentElement) {
      const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
      const first = key && el[key];
      if (first) {
        for (const fiber of [first, first.alternate]) {
          if (!fiber) continue;
          let root = fiber;
          for (let i = 0; i < 256 && root.return; i++) root = root.return;
          if (root.stateNode?.current === root) return fiber;
        }
        return first.alternate ? null : first;
      }
      if (el === field) break;
    }
    return null;
  }
  function thread(editor, field, allowRoute) {
    const view = editor.closest('[data-thread-id],[data-conversation-id]');
    if (view) return asId(view.dataset.threadId ?? view.dataset.conversationId);
    let fiber = currentFiber(editor, field);
    for (let depth = 0; fiber && depth < 180; depth++, fiber = fiber.return) {
      const props = fiber.memoizedProps;
      if (!props) continue;
      const id = props.conversationId ?? props.threadId ?? props.match?.params?.conversationId;
      if (id !== undefined) return asId(id);
    }
    const route =
      allowRoute && win.location.pathname.match(/\/(?:thread|local|c)\/([a-f0-9-]{36})(?:\/|$)/i);
    return asId(route?.[1]);
  }
  function withLimits(slot, data) {
    // Read only an existing active value. No invalidation, requests, keys or
    // account objects cross the renderer boundary.
    try {
      let fiber = currentFiber(slot.control, slot.field);
      for (let depth = 0; fiber && depth < 180; depth++, fiber = fiber.return) {
        const client = fiber.memoizedProps?.value;
        if (typeof client?.getQueryCache !== 'function') continue;
        const queries = client
          .getQueryCache()
          .findAll({ queryKey: ['rate-limit-status'], type: 'active' });
        if (!queries?.length) continue;
        const visible = queries.filter(
          (item) => item?.state?.data && Object.hasOwn(item.state.data, 'rate_limit'),
        );
        if (visible.length !== 1) return { ...data, hideQuota: true };
        const current = visible[0].state;
        const updated = current.dataUpdatedAt;
        if (!Number.isFinite(updated) || updated <= 0) return { ...data, hideQuota: true };
        if (data.quotaAt > updated && data.quotaAt >= slot.since) return data;
        return { ...data, quotaAt: updated, quotaGroups: quotaGroups(current.data.rate_limit) };
      }
    } catch {
      /* Legacy versions expose only the local usage event. */
    }
    return data;
  }
  function darkTheme(field) {
    for (let node = field; node; node = node.parentElement) {
      const style = win.getComputedStyle(node);
      const match = style.backgroundColor.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
      if (match) return +match[1] * 0.2126 + +match[2] * 0.7152 + +match[3] * 0.0722 < 137;
    }
    const scheme = win.getComputedStyle(field).colorScheme;
    if (scheme === 'light' || scheme === 'dark') return scheme === 'dark';
    return win.matchMedia('(prefers-color-scheme:dark)').matches;
  }
  function create(field, control) {
    const host = doc.createElement('span');
    host.setAttribute('data-codex-glance', '');
    host.setAttribute('translate', 'no');
    host.setAttribute('contenteditable', 'false');
    host.style.display = 'contents';
    const root = host.attachShadow({ mode: 'open' });
    const sizing = doc.createElement('style');
    sizing.textContent =
      ':host{display:contents}#glance-strip{display:inline-flex;align-items:center;position:relative;flex:none;margin-inline:6px;font-size:12.5px;line-height:normal}';
    const strip = doc.createElement('span');
    strip.id = 'glance-strip';
    root.append(sizing, strip);
    control.after(host);
    return { field, control, host, strip, id: null, since: Date.now(), stamp: '' };
  }
  function remove(slot) {
    slot.strip._glanceState?.dispose();
    slot.host.remove();
    slots.delete(slot.field);
  }
  function sync(rows) {
    if (stopped) return [];
    const fields = [...doc.querySelectorAll('[data-composer-rows]')];
    const live = new Set(),
      ids = new Set();
    const incoming = Array.isArray(rows)
      ? new Map(rows.filter((s) => asId(s?.conversationId)).map((s) => [asId(s.conversationId), s]))
      : null;
    for (const field of fields) {
      const editor = [...field.querySelectorAll('[contenteditable="true"],textarea')].find(shown);
      const left = field.querySelector('[data-composer-leading-controls]');
      const right = field.querySelector('[data-composer-trailing-controls]');
      if (!editor || !left || !right) continue;
      const control = ['permissions', 'add-context']
        .map((type) =>
          [...left.querySelectorAll('[data-composer-navigation-target="' + type + '"]')].find(
            shown,
          ),
        )
        .find(Boolean);
      if (!control || ![...right.querySelectorAll('button,[role="button"]')].some(shown)) continue;
      // Defer to another installed composer extension if it already owns the gap.
      if (left.querySelector('[data-agy-capsule-main]')) continue;
      let slot = slots.get(field);
      if (
        slot &&
        (slot.control !== control ||
          control.nextElementSibling !== slot.host ||
          !slot.host.isConnected)
      ) {
        remove(slot);
        slot = null;
      }
      if (!slot) {
        slot = create(field, control);
        slots.set(field, slot);
      }
      const id = thread(editor, field, fields.length === 1);
      if (id) ids.add(id);
      live.add(field);
      const changed = slot.id !== id;
      if (changed) {
        slot.id = id;
        slot.since = Date.now();
        slot.stamp = '';
      }
      if (!changed && !incoming) continue;
      const raw = incoming?.get(id) || { conversationId: id, contextPending: true };
      const data = withLimits(slot, raw);
      const dark = darkTheme(field);
      const now = Date.now();
      const stamp = JSON.stringify([data, dark, Math.floor(now / 1000)]);
      if (stamp !== slot.stamp || !slot.strip._glanceState?.app.isConnected) {
        renderGlance(slot.strip, data, { look, dark });
        slot.stamp = stamp;
      } else slot.strip._glanceState.resize();
    }
    for (const slot of slots.values()) if (!live.has(slot.field)) remove(slot);
    return [...ids].slice(0, 8);
  }
  const observer = new win.MutationObserver(() => {
    if (!frame)
      frame = win.requestAnimationFrame(() => {
        frame = 0;
        sync();
      });
  });
  observer.observe(doc.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-thread-id', 'data-conversation-id'],
  });
  const timer = win.setInterval(() => {
    if (Date.now() - lastBeat > 15000) {
      dispose();
      return;
    }
    sync();
  }, 1100);
  function dispose() {
    stopped = true;
    win.clearInterval(timer);
    win.cancelAnimationFrame(frame);
    observer.disconnect();
    win.removeEventListener('pagehide', dispose);
    for (const slot of slots.values()) remove(slot);
    if (win.__codexGlance === api) delete win.__codexGlance;
  }
  const api = {
    read() {
      lastBeat = Date.now();
      return sync();
    },
    update(rows) {
      lastBeat = Date.now();
      sync(rows);
      return slots.size;
    },
    dispose,
  };
  win.addEventListener('pagehide', dispose, { once: true });
  return api;
}
if (!document.body || window.top !== window) return false;
window.__codexGlance?.dispose?.();
window.__codexGlance = mountGlance(document,renderGlance,quotaGroups,look);
return true;
})
