import { openPreview } from './browser.mjs';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const { browser, page, errors, dir } = await openPreview(2);
try {
  mkdirSync(dir, { recursive: true });
  for (const [look, pane, scheme, id] of [
    ['glow', 'cache', 'dark', 'cache'],
    ['glow', 'quota', 'dark', 'glance'],
    ['glow', 'context', 'dark', 'context'],
    ['glow', 'speed', 'dark', 'speed'],
    ['line', 'quota', 'light', 'line'],
    ['glow', 'overview', 'dark', 'compact'],
  ]) {
    await page.setViewportSize({ width: pane === 'overview' ? 780 : 860, height: 560 });
    await page.mouse.move(1, 1);
    await page.evaluate(
      ({ look, pane, scheme }) => {
        const mode = document.querySelector('nav [data-look=' + look + ']');
        mode.click();
        if (document.documentElement.style.colorScheme !== scheme)
          document.getElementById('theme').click();
        const frame = document.getElementById('frame');
        const shadow = document.getElementById('glance-host').shadowRoot;
        shadow.querySelector('#glance-strip')._glanceState.close();
        if (pane !== 'overview')
          shadow
            .querySelector('[data-show=' + pane + ']')
            .dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
        else
          queueMicrotask(() => {
            frame.dataset.mode = 'overview';
          });
      },
      { look, pane, scheme },
    );
    await page.waitForTimeout(230);
    const panel = page.locator('.cg-pop');
    if (pane !== 'overview') {
      assert.equal(await page.locator('.cg-pane:not([hidden])').getAttribute('data-pane'), pane);
      const r = await panel.boundingBox(),
        mark = await page.locator('#wordmark').boundingBox();
      assert(
        r && (!mark || r.x > mark.x + mark.width || r.x + r.width < mark.x),
        'wordmark overlapped ' + id,
      );
    }
    const clip = await page.locator('main').boundingBox();
    await page.screenshot({ path: join(dir, id + '.png'), clip });
    console.log(id, clip.width * 2, clip.height * 2);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
