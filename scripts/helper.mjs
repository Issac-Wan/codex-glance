// The portable launcher detaches only after this helper has a live document.
import { runSession, sessionControl } from '../src/session.mjs';

async function main() {
  const { GLANCE_OWNER_PID, GLANCE_PORT_PATH, GLANCE_PORT, GLANCE_STYLE, GLANCE_FINGERPRINT } =
    process.env;
  const owner = Number(GLANCE_OWNER_PID);
  if (
    !process.send ||
    process.platform !== 'win32' ||
    !Number.isSafeInteger(owner) ||
    owner < 1 ||
    !GLANCE_PORT_PATH ||
    !GLANCE_FINGERPRINT
  )
    throw Error('Use Start-Glance.cmd');
  const control = sessionControl(GLANCE_STYLE);
  const stop = () => control.command('stop');
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  let ready = false;
  process.once('disconnect', () => {
    if (!ready) stop();
  });
  await runSession({
    file: GLANCE_PORT_PATH,
    port: Number(GLANCE_PORT),
    fingerprint: GLANCE_FINGERPRINT,
    alive() {
      try {
        // Signal zero checks existence without sending a signal.
        process.kill(owner, 0);
        return true;
      } catch {
        return false;
      }
    },
    control,
    report(status) {
      if (!ready && process.connected && (status === 'READY' || status === 'INLINE')) {
        ready = true;
        process.send('READY');
      }
    },
  });
  if (!ready) throw Error('No compatible document');
}
main().catch(() => {
  process.stderr.write('Codex Glance could not attach. See README.md.\n');
  process.exitCode = 1;
});
