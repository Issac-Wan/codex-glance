// Private bridge for the Codex Desktop process explicitly launched by the user.
// Local endpoints, frame scoping and origin checks follow Codex Capsule v0.4.3
// (MIT). No server, remote control API or remote script loading is exposed.
import { get } from 'node:http';
import { validThread } from './usage.mjs';
const origin = 'app://-';
function codexPage(value) {
  if (typeof value !== 'string' || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'app:' && url.host === '-' && !url.username && !url.password && !url.port;
}
export function allowedTarget(target, port) {
  return (
    Number.isInteger(port) &&
    port >= 1024 &&
    port <= 65535 &&
    target?.type === 'page' &&
    /^[A-Fa-f0-9]{16,64}$/.test(target.id) &&
    typeof target.id === 'string' &&
    codexPage(target.url) &&
    target.webSocketDebuggerUrl === 'ws://127.0.0.1:' + port + '/devtools/page/' + target.id
  );
}
export function activePort(text) {
  const [raw, path] = String(text).trim().split(/\r?\n/);
  const port = Number(raw);
  if (
    !/^\d{4,5}$/.test(raw) ||
    port < 1024 ||
    port > 65535 ||
    !/^\/devtools\/browser\/[a-f0-9-]{36}$/i.test(path)
  )
    return null;
  return { port, path };
}
function localJson(port, path) {
  return new Promise((resolve, reject) => {
    // A one-off loopback request with no redirects or proxy traversal.
    const req = get(
      { hostname: '127.0.0.1', port, path, agent: false, signal: AbortSignal.timeout(2600) },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(Error('Unexpected response'));
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (part) => {
          body += part;
          if (body.length > 2 * 1024 * 1024) req.destroy(Error('Unexpected response length'));
        });
        res.on('error', reject);
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch {
            reject(Error('Unexpected response format'));
          }
        });
      },
    );
    req.on('error', reject);
  });
}
export async function pagesForLaunch(endpoint) {
  const { port, path } = endpoint;
  const version = await localJson(port, '/json/version');
  if (version.webSocketDebuggerUrl !== 'ws://127.0.0.1:' + port + path)
    throw Error('Desktop launch changed');
  const list = await localJson(port, '/json/list');
  return Array.isArray(list) ? list.filter((t) => allowedTarget(t, port)).slice(0, 8) : [];
}
// Keep the document-specific ID, not a reusable context index. A navigation
// invalidates outstanding work. The only caller sends the packaged UI, an
// ID query, metric snapshots, and the cleanup call.
export async function connectComposer(target, port, look, bundle, read, Socket = WebSocket) {
  if (!allowedTarget(target, port)) throw Error('Unsupported page');
  const ws = new Socket(target.webSocketDebuggerUrl);
  const outstanding = new Map();
  let frame,
    context,
    installed,
    visible = false,
    sequence = 0,
    closed = false;
  function retire() {
    if (closed) return;
    closed = true;
    for (const finish of outstanding.values()) finish(null);
    outstanding.clear();
    if (ws.readyState < 2) ws.close();
  }
  const request = (method, params = {}) =>
    new Promise((resolve, reject) => {
      if (closed || ws.readyState !== 1) {
        reject(Error('Closed page'));
        return;
      }
      const id = ++sequence;
      const timer = setTimeout(() => {
        retire();
      }, 3500);
      const finish = (result) => {
        clearTimeout(timer);
        outstanding.delete(id);
        if (result == null || result.exceptionDetails) reject(Error('Renderer unavailable'));
        else resolve(result);
      };
      outstanding.set(id, finish);
      try {
        ws.send(JSON.stringify({ id, method, params }));
      } catch {
        retire();
      }
    });
  const run = async (key, expression) => {
    if (!key || key !== context || closed) return;
    const result = await request('Runtime.evaluate', {
      uniqueContextId: key,
      expression,
      returnByValue: true,
      silent: true,
    });
    return key === context ? result?.result?.value : undefined;
  };
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Page connection timed out')), 3000);
      ws.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      ws.onerror = ws.onclose = () => {
        clearTimeout(timer);
        reject(Error('Page not available'));
      };
    });
    ws.onclose = ws.onerror = retire;
    ws.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg.method === 'Runtime.executionContextCreated') {
        const c = msg.params?.context;
        if (c?.auxData?.isDefault && c.auxData.frameId === frame) {
          context = c.origin === origin ? c.uniqueId : null;
          installed = null;
        }
      } else if (
        msg.method === 'Runtime.executionContextsCleared' ||
        (msg.method === 'Runtime.executionContextDestroyed' &&
          msg.params?.executionContextUniqueId === context)
      ) {
        context = null;
        installed = null;
      }
      outstanding.get(msg.id)?.(msg.result);
    };
    const top = (await request('Page.getFrameTree')).frameTree?.frame;
    if (!top?.id || !codexPage(top.url)) throw Error('Unknown document');
    frame = top.id;
    await request('Runtime.enable');
    return {
      get closed() {
        return closed;
      },
      get visible() {
        return visible && !closed && !!context && installed === context;
      },
      async refresh() {
        visible = false;
        const key = context;
        if (!key || closed) return false;
        if (installed !== key) {
          const init = await run(key, bundle + '(' + (look === 'line' ? "'line'" : "'glow'") + ')');
          if (!init) return false;
          installed = key;
        }
        const ids = await run(key, 'window.__codexGlance?.read()');
        if (!Array.isArray(ids)) {
          installed = null;
          return false;
        }
        const rows = await Promise.all(
          [...new Set(ids.filter(validThread))].slice(0, 8).map((id) => read(id)),
        );
        if (!context || context !== key) return false;
        const result = await run(
          key,
          'window.__codexGlance?.update(' + JSON.stringify(rows.filter(Boolean)) + ')',
        );
        // A welcome screen without a composer is still a valid, ready document.
        visible = Number.isInteger(result) && result > 0 && context === key;
        return Number.isInteger(result);
      },
      async close() {
        try {
          if (installed === context) await run(context, 'window.__codexGlance?.dispose()');
        } finally {
          retire();
        }
      },
    };
  } catch (error) {
    retire();
    throw error;
  }
}
