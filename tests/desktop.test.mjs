import assert from 'node:assert/strict';
import test from 'node:test';
import { allowedTarget, activePort, connectComposer } from '../src/desktop.mjs';

const port = 45789;
const id = 'ECCA3214567890CEECCA3214567890CE';
const path = '/devtools/browser/aaaaaaaa-bbbb-4ccc-8ddd-012345678900';
const target = {
  id,
  type: 'page',
  url: 'app://-/index.html',
  webSocketDebuggerUrl: 'ws://127.0.0.1:' + port + '/devtools/page/' + id,
};
test('Requires an ephemeral local page from the verified Codex launch', () => {
  assert(allowedTarget(target, port));
  assert.deepEqual(activePort(port + '\r\n' + path), { port, path });
  for (const value of [
    '123\n' + path,
    '99999\n' + path,
    port + '\n/unknown',
    port + '\n' + path + '?x',
    String(port),
  ]) {
    assert.equal(activePort(value), null);
  }
  for (const item of [
    { type: 'worker' },
    { url: 'https://example.invalid' },
    { url: 'app://other/index.html' },
    { url: 'app://user@-/' },
    { url: 'app://-:456/index.html' },
    { id: id + 'A' },
    { id: 'x' },
    { webSocketDebuggerUrl: target.webSocketDebuggerUrl.replace('127.0.0.1', 'localhost') },
    { webSocketDebuggerUrl: target.webSocketDebuggerUrl + '?next=x' },
  ]) {
    assert(!allowedTarget({ ...target, ...item }, port));
  }
  assert(!allowedTarget(target, port + 1));
});
test('No socket is created for unsupported origins', async () => {
  let attempts = 0;
  class Socket {
    constructor() {
      attempts++;
    }
  }
  await assert.rejects(
    connectComposer({ ...target, url: 'file:///test.html' }, port, 'glow', '', () => null, Socket),
    /Unsupported page/,
  );
  assert.equal(attempts, 0);
});
