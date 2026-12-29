// Exercise the delivered desktop bundle in Chromium using a simulated local
// DevTools transport. No ports, desktop apps, user data, or logins are needed.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { openPreview } from '../scripts/browser.mjs';
import { connectComposer } from '../src/desktop.mjs';

const first = '00000000-1111-4222-8333-000000000001',
  second = '00000000-1111-4222-8333-000000000002';
const tag = 'ACBDEF1234567890ACBDEF1234567890';
const port = 43210;
const target = {
  type: 'page',
  id: tag,
  url: 'app://-/index.html',
  webSocketDebuggerUrl: 'ws://127.0.0.1:' + port + '/devtools/page/' + tag,
};
const bundle = readFileSync(new URL('../dist/glance.js', import.meta.url), 'utf8').trim();
const fixture =
  readFileSync(new URL('../demo/template.html', import.meta.url), 'utf8').split('<script>')[0] +
  '</body></html>';
const { browser, page, errors } = await openPreview();
const settle = () =>
  page.evaluate(
    () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => res()))),
  );
let socket;
class LocalFixture {
  constructor(url) {
    assert.equal(url, target.webSocketDebuggerUrl);
    socket = this;
    this.readyState = 0;
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen();
    });
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  emit(msg) {
    this.onmessage({ data: JSON.stringify(msg) });
  }
  navigate(origin = 'app://-') {
    this.emit({ method: 'Runtime.executionContextsCleared' });
    this.emit({
      method: 'Runtime.executionContextCreated',
      params: {
        context: { origin, uniqueId: 'doc', auxData: { frameId: 'root', isDefault: true } },
      },
    });
  }
  async send(message) {
    const { method, id, params } = JSON.parse(message);
    let result;
    if (method === 'Page.getFrameTree')
      result = { frameTree: { frame: { url: target.url, id: 'root' } } };
    else if (method === 'Runtime.enable') {
      this.navigate();
      result = {};
    } else {
      assert.equal(method, 'Runtime.evaluate');
      assert.equal(params.uniqueContextId, 'doc');
      result = { result: { value: await page.evaluate(params.expression) } };
    }
    this.emit({ id, result });
  }
}
try {
  const sample = await page.evaluate(() => sample);
  for (const look of ['glow', 'line']) {
    await page.goto('about:blank');
    await page.setContent(fixture);
    await page.evaluate((first) => {
      document.querySelector('#glance-host').remove();
      document.querySelector('#placeholder').setAttribute('contenteditable', 'true');
      document.querySelector('#composer').dataset.threadId = first;
      const hidden = document.createElement('textarea');
      hidden.hidden = true;
      document.querySelector('#composer').prepend(hidden);
    }, first);
    const seen = [];
    const read = async (id) => {
      seen.push(id);
      return {
        ...sample,
        conversationId: id,
        cachedIn: id === first ? 94186 : 0,
        recent:
          id === first
            ? [
                { turn: 11, value: 61 },
                { turn: 12, value: 86.4 },
              ]
            : [],
      };
    };
    const channel = await connectComposer(target, port, look, bundle, read, LocalFixture);
    const refresh = async () => {
      assert(await channel.refresh());
      await settle();
    };
    const glance = page.locator('#codex-glance');
    const labels = () => glance.locator('.cg-hud [data-number]:visible').allTextContents();
    await refresh();
    assert.equal(channel.visible, true);
    assert.deepEqual(seen, [first]);
    assert(await glance.locator('.cg-spark').isVisible());
    assert.equal(await glance.locator('.cg-trend').getAttribute('aria-label'), '最近 2 轮');
    assert.deepEqual(await labels(), ['38%', '96.8%', '86.4', '94%', '61%']);
    assert.equal(await glance.locator('.cg-stage').getAttribute('data-look'), look);
    assert.equal(await page.locator('[data-codex-glance]').count(), 1);
    await glance.locator('.cg-cache').click({ timeout: 2000 });
    await refresh();
    assert(await glance.locator('.cg-pop').isVisible());
    await page.evaluate((id) => {
      document.querySelector('#composer').dataset.threadId = id;
    }, second);
    await settle();
    assert(await glance.locator('.cg-pop').isHidden());
    assert(!(await labels()).includes('96.8%'));
    await refresh();
    assert.equal(seen.at(-1), second);
    assert(await glance.locator('.cg-spark').isHidden());
    assert.equal((await labels())[1], '0.0%');
    // Desktop can keep the active composer over 400 levels below the root.
    // The alternate must still be ignored and the quota provider found.
    await page.evaluate(
      ({ first, second }) => {
        delete document.querySelector('#composer').dataset.threadId;
        const root = { stateNode: {} };
        root.stateNode.current = root;
        const nested = (parent, depth) => {
          for (let i = 0; i < depth; i++) parent = { return: parent };
          return parent;
        };
        const active = { memoizedProps: { conversationId: first }, return: nested(root, 414) };
        document.querySelector('#placeholder').__reactFiber$fixture = {
          memoizedProps: { conversationId: second },
          alternate: active,
        };
        const rate = {
          primary_window: { used_percent: 40, limit_window_seconds: 18000 },
          secondary_window: { used_percent: 50, limit_window_seconds: 604800 },
        };
        window.rows = [{ state: { data: { rate_limit: rate }, dataUpdatedAt: Date.now() } }];
        document.querySelector('.access').__reactFiber$fixture = nested(
          {
            return: nested(root, 239),
            memoizedProps: { value: { getQueryCache: () => ({ findAll: () => window.rows }) } },
          },
          200,
        );
      },
      { first, second },
    );
    await refresh();
    assert.equal(seen.at(-1), first);
    assert.deepEqual(await labels(), ['38%', '96.8%', '86.4', '60%', '50%']);
    await page.evaluate(() => window.rows.push(window.rows[0]));
    await refresh();
    assert.deepEqual(await labels(), ['38%', '96.8%', '86.4']);
    await page.evaluate(() => {
      window.rows = [];
    });
    for (const contents of [false, true]) {
      if (contents)
        await page.evaluate(() => {
          const row = document.querySelector('#row');
          row.style.display = 'flex';
          for (const el of row.children) el.style.display = 'contents';
          row.querySelector('.progress').style.marginLeft = 'auto';
        });
      for (const width of [780, 680, 550, 445, 360, 780]) {
        await page.setViewportSize({ width, height: 560 });
        await refresh();
        const layout = await page.evaluate(() => {
          const host = document.querySelector('[data-codex-glance]');
          const hud = host.shadowRoot.querySelector('.cg-hud').getBoundingClientRect();
          const rect = (sel) => document.querySelector(sel).getBoundingClientRect();
          return {
            w: hud.width,
            overlap:
              hud.width > 0 &&
              (hud.left < rect('.access').right || hud.right > rect('.progress').left - 3),
            shifted: rect('.stop').right > rect('#composer').right,
            working: [...document.querySelectorAll('#row button')].every((b) => {
              const r = b.getBoundingClientRect();
              return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
            }),
          };
        });
        assert(
          layout.working && !layout.overlap && !layout.shifted,
          JSON.stringify({ look, width, contents, layout }),
        );
        if (width === 780) assert.equal((await labels()).length, 5);
      }
    }
    await page.evaluate(() => {
      document.querySelector('.access').remove();
    });
    await refresh();
    assert.equal(await page.locator('.add + [data-codex-glance]').count(), 1);
    const previous = seen.length;
    socket.navigate('https://example.invalid');
    assert.equal(channel.visible, false);
    assert.equal(await channel.refresh(), false);
    assert.equal(seen.length, previous);
    socket.navigate();
    await refresh();
    assert.equal(await glance.count(), 1);
    await page.evaluate(() => document.querySelector('#row').remove());
    await refresh();
    assert.equal(channel.visible, false);
    assert.equal(await glance.count(), 0);
    await channel.close();
    assert.equal(await page.evaluate(() => !!window.__codexGlance), false);
    console.log(look, 'passed desktop integration, 12 layouts, navigation, live quota and cleanup');
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
