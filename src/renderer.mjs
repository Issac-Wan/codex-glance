// The same component powers the offline preview and the desktop extension.
// Never interpolate conversation or account data into the static template.
export function paint(strip, data, options, template, measure, recordSpeed) {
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
