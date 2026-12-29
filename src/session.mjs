// Both launch modes own exactly one process and its original port file.
// The tray sends only theme names, pause and stop over inherited standard input.
import { readFile } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';
import { createReader } from './reader.mjs';
import { activePort, connectComposer, pagesForLaunch } from './desktop.mjs';

export function sessionControl(style) {
  if (!['glow', 'line'].includes(style)) throw Error('Invalid theme');
  const control = { style, paused: false, stopped: false, revision: 0 };
  control.command = (value) => {
    if (control.stopped) return;
    if (!['glow', 'line', 'stop', 'pause'].includes(value)) return;
    control.revision++;
    if (value === 'stop') control.stopped = true;
    else if (value === 'pause') control.paused = true;
    else if (value === 'glow' || value === 'line') {
      control.style = value;
      control.paused = false;
    }
  };
  return control;
}

export async function runSession(
  { file, port, fingerprint, alive, control, report, managed = false },
  { targets = pagesForLaunch, connect = connectComposer, wait = pause, reader = createReader } = {},
) {
  const endpoint = activePort(fingerprint);
  if (!endpoint || endpoint.port !== port) throw Error('Invalid desktop endpoint');
  const bundle = (await readFile(new URL('../dist/glance.js', import.meta.url), 'utf8')).trim();
  const pages = new Map();
  let read,
    look,
    revision,
    status,
    lastGood = Date.now(),
    discovered = 0;
  function emit(next) {
    if (next !== status) report(next);
    status = next;
  }
  async function drop(id) {
    const page = pages.get(id);
    pages.delete(id);
    await page?.close().catch(() => {});
  }
  const clear = () => Promise.all([...pages.keys()].map(drop));
  const running = () => !control.stopped && alive();
  const active = () => running() && !control.paused && control.revision === revision;
  try {
    while (running()) {
      if ((await readFile(file, 'utf8').catch(() => null)) !== fingerprint) break;
      if (control.revision !== revision) {
        await clear();
        read = null;
        look = control.style;
        revision = control.revision;
        status = null;
        discovered = 0;
        lastGood = Date.now();
      }
      if (control.paused) {
        // Drop sockets and the usage cache. Re-enable only while the original
        // process and its exact endpoint still exist.
        emit('PAUSED');
        await wait(500);
        continue;
      }
      if (!active()) continue;
      // Closing all windows can leave Codex in the tray. Keep the managed
      // session available for a later window, but never follow a different PID.
      if (!managed && Date.now() - lastGood > 35000) throw Error('No compatible document');
      if (!pages.size || Date.now() - discovered > 5000) {
        const list = await targets(endpoint).catch(() => null);
        if (list) {
          discovered = Date.now();
          for (const [id, page] of pages)
            if (page.closed || !list.some((t) => t.id === id)) await drop(id);
          for (const target of list) {
            if (!active()) break;
            if (pages.has(target.id)) continue;
            read ??= reader();
            const page = await connect(target, port, look, bundle, (id) =>
              active() ? read(id) : null,
            ).catch(() => null);
            if (page) pages.set(target.id, page);
          }
        }
      }
      let connected = false;
      await Promise.all(
        [...pages].map(async ([id, page]) => {
          if (!active()) return;
          if (page.closed) return drop(id);
          try {
            if (await page.refresh()) {
              lastGood = Date.now();
              connected = true;
            }
          } catch {
            await drop(id);
          }
        }),
      );
      if (!active()) continue;
      if (connected) emit([...pages.values()].some((page) => page.visible) ? 'INLINE' : 'READY');
      else if (managed && !pages.size) {
        read = null;
        emit('WINDOW');
      } else if (status) emit('CONNECTING');
      await wait(managed && !pages.size ? 2000 : 1000);
    }
  } finally {
    await clear();
  }
}
