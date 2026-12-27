// Session-only helper. The launcher first verifies the owner of the ephemeral
// local port. Refuse to follow the port file to a different browser process.
import { readFile } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';
import { createReader } from '../src/reader.mjs';
import { activePort, connectComposer, pagesForLaunch } from '../src/desktop.mjs';

async function main() {
  const { GLANCE_OWNER_PID, GLANCE_PORT_PATH, GLANCE_PORT, GLANCE_STYLE } = process.env;
  const owner = Number(GLANCE_OWNER_PID);
  if (
    !process.send ||
    process.platform !== 'win32' ||
    !Number.isSafeInteger(owner) ||
    owner < 1 ||
    !GLANCE_PORT_PATH ||
    !GLANCE_PORT
  )
    throw Error('Use Start-Glance.cmd');
  const fingerprint = await readFile(GLANCE_PORT_PATH, 'utf8');
  const endpoint = activePort(fingerprint);
  if (!endpoint || endpoint.port !== Number(GLANCE_PORT)) throw Error('Invalid desktop endpoint');
  const bundle = (await readFile(new URL('../dist/glance.js', import.meta.url), 'utf8')).trim();
  const read = createReader();
  const pages = new Map();
  let ready = false,
    stopped = false,
    lastGood = Date.now(),
    discovered = 0;
  const stop = () => {
    stopped = true;
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  async function drop(id) {
    const page = pages.get(id);
    pages.delete(id);
    await page?.close().catch(() => {});
  }
  try {
    while (!stopped && Date.now() - lastGood < 35000) {
      // Signal zero checks process existence without sending a signal.
      try {
        process.kill(owner, 0);
      } catch {
        break;
      }
      if ((await readFile(GLANCE_PORT_PATH, 'utf8').catch(() => null)) !== fingerprint) break;
      if (!pages.size || Date.now() - discovered > 5000) {
        const targets = await pagesForLaunch(endpoint).catch(() => null);
        if (targets) {
          discovered = Date.now();
          for (const [id, page] of pages)
            if (page.closed || !targets.some((t) => t.id === id)) await drop(id);
          for (const target of targets) {
            if (pages.has(target.id)) continue;
            const page = await connectComposer(
              target,
              endpoint.port,
              GLANCE_STYLE,
              bundle,
              read,
            ).catch(() => null);
            if (page) pages.set(target.id, page);
          }
        }
      }
      await Promise.all(
        [...pages].map(async ([id, page]) => {
          if (page.closed) {
            await drop(id);
            return;
          }
          try {
            if (await page.refresh()) {
              lastGood = Date.now();
              if (!ready) {
                ready = true;
                process.send('READY');
              }
            }
          } catch {
            await drop(id);
          }
        }),
      );
      await pause(1250);
    }
  } finally {
    await Promise.all([...pages.keys()].map(drop));
  }
  if (!ready) throw Error('No compatible document');
}
main().catch(() => {
  // Never copy a session path, event, URL or error body into a log.
  process.stderr.write('Codex Glance could not attach. See README.md.\n');
  process.exitCode = 1;
});
