// Record real Glance components in the offline fixture with synthetic metrics.
// Only the pointer and the timing between popovers are staged for the README.
import sharp from 'sharp';
import { openPreview } from './browser.mjs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const { browser, page, errors, dir } = await openPreview(1.5);
const frames = [],
  delay = [];
const output = join(dir, 'demo.gif');
try {
  await page.addStyleTag({
    content:
      '#frame #wordmark{top:37px!important;left:50%!important;right:auto!important;transform:translateX(-50%);font-size:24px} #wordmark svg{width:34px} #pointer{position:absolute;z-index:2;pointer-events:none;filter:drop-shadow(0 1px 2px #0009)}',
  });
  const coords = await page.evaluate(() => {
    const box = document.querySelector('main').getBoundingClientRect();
    const points = {};
    for (const el of strip.querySelectorAll('[data-show]')) {
      const r = el.getBoundingClientRect();
      points[el.dataset.show] = [r.x + r.width * 0.59 - box.x, r.y + r.height - 7 - box.y];
    }
    const pointer = document.createElement('div');
    pointer.id = 'pointer';
    pointer.innerHTML =
      '<svg width="17" height="22" viewBox="0 0 17 22" fill="white"><path d="M1 1L15 12L9.5 12.8L12.9 19L9.5 20.6L6 14.3L1.7 18.2Z" stroke="#151922" stroke-width="1.25" stroke-linejoin="round"/></svg>';
    document.querySelector('main').append(pointer);
    return points;
  });
  const clip = await page.locator('main').boundingBox();
  let width, height;
  const take = async (pane, x, y, alpha, hold) => {
    await page.evaluate(
      ({ pane, x, y, alpha }) => {
        const el = strip.querySelector('[data-show="' + pane + '"]');
        if (el.getAttribute('aria-expanded') !== 'true')
          el.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
        const pop = strip.querySelector('.cg-pop');
        pop.style.opacity = String(alpha);
        pop.style.transform = 'translateY(' + (1 - alpha) * 5 + 'px)';
        const p = document.querySelector('#pointer');
        p.style.left = x + 'px';
        p.style.top = y + 'px';
      },
      { pane, x, y, alpha },
    );
    const view = await page.locator('.cg-pop').boundingBox();
    const mark = await page.locator('#wordmark').boundingBox();
    assert(view && view.y >= mark.y + mark.height + 5, 'Panel should clear the logotype');
    const png = await page.screenshot({ clip });
    const { data, info } = await sharp(png)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    width = info.width;
    height = info.height;
    frames.push(data);
    delay.push(hold);
  };
  const order = ['cache', 'speed', 'quota', 'context'];
  for (const [i, pane] of order.entries()) {
    const next = order[(i + 1) % order.length];
    const [x, y] = coords[pane],
      [dx, dy] = coords[next];
    await take(pane, x, y, 1, pane === 'quota' ? 2850 : 2350);
    for (let tick = 1; tick < 12; tick++) {
      const t = tick / 12,
        mix = t * t * (3 - 2 * t);
      const alpha = Math.min(1, Math.abs(t - 0.5) * 3.2);
      await take(
        tick < 6 ? pane : next,
        x + (dx - x) * mix,
        y + (dy - y) * mix + Math.sin(Math.PI * t) * 4,
        alpha,
        40,
      );
    }
  }
  assert.deepEqual(errors, []);
  await sharp(Buffer.concat(frames), {
    raw: { width, height: height * frames.length, channels: 3, pageHeight: height },
  })
    .gif({
      loop: 0,
      delay,
      effort: 5,
      dither: 0.24,
      interFrameMaxError: 4,
      interPaletteMaxError: 5,
    })
    .toFile(output);
  const meta = await sharp(output, { animated: true }).metadata();
  assert(meta.pages >= 32 && meta.pageHeight === height && meta.loop === 0);
  console.log(
    'demo.gif',
    width,
    height,
    meta.pages + ' frames',
    meta.delay.reduce((a, b) => a + b, 0) + 'ms',
  );
} finally {
  await browser.close();
}
