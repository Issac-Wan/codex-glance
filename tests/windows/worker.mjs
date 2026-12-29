// Exercise the production tray protocol with synthetic targets. Do not call
// a desktop launcher, inspect real processes, open a socket or read a chat.
import { appendFile, writeFile, unlink } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { managed } from '../../scripts/start.mjs';
import { runSession } from '../../src/session.mjs';

const file = 'test-endpoint.txt';
const fingerprint = '41789\n/devtools/browser/aaaaaaaa-bbbb-4ccc-8ddd-012345678900';
const note = (text) => appendFile('test-events.txt', text + '\n');
const mode = process.argv[2];

try {
  await managed(
    { app: 'Fixture', paths: [] },
    {
      open: async () => false,
      async start(app, link) {
        if (app !== 'Fixture' || mode === 'failed') throw Error('Simulated failure');
        await note('start ' + link);
        return { exitCode: null, signalCode: null };
      },
      async confirm() {
        await writeFile(file, fingerprint);
        return { file, port: 41789, fingerprint };
      },
      session(options) {
        return runSession(options, {
          targets: async () => [{ id: 1 }],
          async connect(target, port, look) {
            await note(look);
            return { visible: true, refresh: async () => true, close: () => note('close') };
          },
          wait: () => wait(20),
          reader: () => {
            return () => null;
          },
        });
      },
    },
  );
} catch {
  process.exitCode = 1;
} finally {
  await unlink(file).catch(() => {});
}
