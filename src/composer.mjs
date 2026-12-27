// Desktop layout detection and the active rate-limit view are adapted from
// mahorinpa/codex-capsule v0.4.3, MIT. This component owns only its shadow DOM.
export function mountGlance(doc, renderGlance, quotaGroups, look = 'glow') {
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
