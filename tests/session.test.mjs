import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rmdir, writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sessionControl, runSession } from '../src/session.mjs';
import { launchRequest } from '../src/windows.mjs';

const port = 45789;
const fingerprint = port + '\r\n/devtools/browser/aaaaaaaa-bbbb-4ccc-8ddd-012345678900';
const id = '00000000-1111-4222-8333-000000000001';
const link = 'codex://threads/' + id;

test('Managed launches only accept themes and simple, non-action navigation', () => {
  for (const url of ['', link, 'codex://settings', 'codex://skills/', 'codex://threads/new']) {
    for (const look of ['glow', 'line']) {
      assert.deepEqual(launchRequest('launch ' + look + (url ? ' ' + url : '')), {
        look,
        link: url,
      });
    }
  }
  for (const invalid of [
    '--remote-debugging-port=9999',
    link + ' --other',
    link + '?prompt=test',
    'file:///' + id,
    'codex://new?prompt=hello',
    'codex://pets/install',
    'codex://plugins/install/test',
    'codex://settings#test',
    'codex://threads/..',
    'codex://oauth/token',
    'codex://threads/new\npause',
    'codex://settings/' + 'a'.repeat(512),
  ])
    assert.equal(launchRequest('launch glow ' + invalid), null);
  for (const invalid of [undefined, null, '', 'launch', 'launch dark', 'start glow', 'stop'])
    assert.equal(launchRequest(invalid), null);
});

test('Stop is final and unknown pipe messages cannot re-enable monitoring', () => {
  assert.throws(() => sessionControl('other'));
  const ctl = sessionControl('line');
  ctl.command('pause');
  ctl.command('enable');
  assert(ctl.paused);
  ctl.command('glow');
  assert(!ctl.paused);
  assert.equal(ctl.style, 'glow');
  ctl.command('stop');
  ctl.command('line');
  assert(ctl.stopped);
  assert.equal(ctl.style, 'glow');
});

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'glance-test-'));
  const file = join(dir, 'DevToolsActivePort');
  await writeFile(file, fingerprint);
  t.after(async () => {
    await unlink(file);
    await rmdir(dir);
  });
  const control = sessionControl('glow');
  const events = [];
  let reads = 0,
    caches = 0,
    open = 0,
    rounds = 0;
  const options = {
    port,
    file,
    fingerprint,
    control,
    alive: () => true,
    report: (s) => events.push(s),
  };
  const mock = {
    targets: async () => [{ id: 1 }, { id: 2 }],
    reader() {
      ++caches;
      return () => ++reads;
    },
    async connect(target, value, look, bundle, read) {
      assert.equal(value, port);
      assert(bundle.includes('codexGlance'));
      events.push('install ' + look);
      ++open;
      return {
        visible: false,
        async refresh() {
          await read(id);
          this.visible = target.id === 1 && rounds > 0;
          return true;
        },
        async close() {
          --open;
          events.push('dispose');
        },
      };
    },
    async wait() {
      if (++rounds > 8) throw Error('Unexpected polling');
    },
  };
  return { options, events, mock, stats: () => ({ reads, caches, open, rounds }) };
}

test('The tray distinguishes a welcome page, a live composer, pause, resume and a theme change', async (t) => {
  const { options, events, mock, stats } = await fixture(t);
  const tick = mock.wait;
  mock.wait = async () => {
    await tick();
    const { rounds } = stats();
    if (rounds === 2) options.control.command('pause');
    if ([3, 4].includes(rounds))
      assert.deepEqual(stats(), { reads: 4, caches: 1, open: 0, rounds });
    if (rounds === 4) options.control.command('glow');
    if (rounds === 5) options.control.command('line');
    if (rounds === 6) options.control.command('stop');
  };
  await runSession(options, mock);
  assert.deepEqual(events, [
    'install glow',
    'install glow',
    'READY',
    'INLINE',
    'dispose',
    'dispose',
    'PAUSED',
    'install glow',
    'install glow',
    'INLINE',
    'dispose',
    'dispose',
    'install line',
    'install line',
    'INLINE',
    'dispose',
    'dispose',
  ]);
  assert.deepEqual(stats(), { reads: 8, caches: 3, open: 0, rounds: 6 });
});

test('Owner exit or a changed port fingerprint disposes all pages without following the new browser', async (t) => {
  for (const change of ['exit', 'fingerprint', 'paused']) {
    const { options, mock, stats } = await fixture(t);
    let alive = true;
    options.alive = () => alive;
    const tick = mock.wait;
    mock.wait = async () => {
      await tick();
      if (change === 'exit') alive = false;
      else {
        if (change === 'paused') options.control.command('pause');
        await writeFile(options.file, fingerprint.replace('aaaa', 'ffff'));
      }
    };
    await runSession(options, mock);
    assert.equal(stats().reads, 2);
    assert.equal(stats().open, 0);
  }
});

test('An invalid initial fingerprint or a vanished owner never opens a page', async (t) => {
  const { options, mock, stats } = await fixture(t);
  await assert.rejects(runSession({ ...options, port: 9999 }, mock));
  await runSession({ ...options, alive: () => false }, mock);
  assert.equal(stats().open, 0);
  assert.equal(stats().caches, 0);
});

test('An empty tray can regain a composer without a second launch', async (t) => {
  const { options, mock, stats, events } = await fixture(t);
  let n = 0;
  mock.targets = async () => (++n < 25 ? [] : [{ id: 1 }]);
  mock.wait = async (ms) => {
    if (n < 25) assert.equal(ms, 2000);
    if (n === 25) options.control.command('stop');
    assert(n <= 25);
  };
  await runSession({ ...options, managed: true }, mock);
  assert.deepEqual(events, ['WINDOW', 'install glow', 'READY', 'dispose']);
  assert.equal(stats().open, 0);
});
