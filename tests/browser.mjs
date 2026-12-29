// Offline regression tests for the preview and the serialized component.
import assert from 'node:assert/strict';
import { openPreview } from '../scripts/browser.mjs';

const { browser, page, errors } = await openPreview();
const at = (selector) => page.locator(selector);
const readings = () => at('.cg-hud [data-number]:visible').allTextContents();
const current = () => at('.cg-pop:visible h3').textContent({ timeout: 2000 });
const update = (data) =>
  page.evaluate((data) => {
    project({ ...sample, ...data });
  }, data);
const settle = () =>
  page.evaluate(
    () =>
      new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
try {
  assert.deepEqual(await readings(), ['38%', '96.8%', '86.4', '94%', '61%']);
  assert.equal(await current(), '缓存命中率');
  assert.equal(await at('[data-miss]').textContent(), '3,114');
  for (const [type, title] of Object.entries({
    speed: '生成速度',
    context: '上下文占用',
    quota: '剩余额度',
    cache: '缓存命中率',
  })) {
    await at('.cg-' + type).hover();
    assert.equal(await current(), title);
    const popup = await at('.cg-pop').boundingBox(),
      composer = await at('#composer').boundingBox();
    assert(
      popup.y + popup.height < composer.y &&
        popup.y >= 0 &&
        popup.x >= 0 &&
        popup.x + popup.width <= 860,
    );
  }
  await at('.cg-cache').click();
  await at('.cg-context').hover();
  assert.equal(await current(), '上下文占用');
  assert.equal(await at('.cg-pop button').count(), 0);
  await at('.cg-context').click();
  await page.mouse.move(1, 1);
  await at('.cg-pop').waitFor({ state: 'hidden', timeout: 1500 });
  await at('.cg-speed').hover();
  await page.keyboard.press('Escape');
  assert(await at('.cg-pop').isHidden());
  await at('.cg-context').focus();
  await page.keyboard.press('Enter');
  assert.equal(await current(), '上下文占用');
  await at('#placeholder').click();
  assert(await at('.cg-pop').isHidden());
  await at('.cg-quota').focus();
  await page.keyboard.press('Enter');
  assert.equal(await current(), '剩余额度');
  for (const row of await at('.cg-account .cg-row').all()) {
    const icon = await row.locator('svg').boundingBox();
    const number = await row.locator('[data-number]').boundingBox();
    const reset = await row.locator('small').boundingBox();
    assert(icon.width === 16 && number.x - icon.x - icon.width <= 8);
    assert(reset.x > number.x + number.width && reset.y < number.y + number.height);
  }
  await page.keyboard.press('Enter');
  assert(await at('.cg-pop').isHidden());
  await at('.cg-speed').focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('Escape');
  assert(await at('.cg-speed').evaluate((el) => el === el.getRootNode().activeElement));
  console.log('Verified readings, compact quota rows, hover, keyboard and dismissal');

  await update({
    cachedIn: 0,
    quotaGroups: [{ buckets: [{ window: 'weekly', remainingFraction: 0 }] }],
  });
  assert.deepEqual(await readings(), ['38%', '0.0%', '86.4', '0%']);
  await update({ cachedIn: null, quotaStaleAt: 1, requestTimingAvailable: false });
  assert.deepEqual(await readings(), ['38%', '—', '—', '—', '—']);
  await update({ hideQuota: true, contextPending: true });
  assert.deepEqual(await readings(), ['—', '—', '86.4']);
  await page.evaluate(() => {
    renderGlance(strip, sample, { showCache: false });
  });
  await settle();
  assert.deepEqual(await readings(), ['38%', '86.4', '94%', '61%']);
  await at('.cg-context').click();
  assert.equal(await at('.cg-window .cg-info b').first().textContent(), '96.8%');
  await update({ conversationId: 'new', cachedIn: 0 });
  assert(await at('.cg-pop').isHidden());
  assert(await at('.cg-spark').isHidden());
  assert.equal(await page.evaluate(() => strip._glanceState.history.length), 1);
  await update({});
  await at('#theme').click();
  assert.equal(
    await at('#codex-glance').evaluate((el) => getComputedStyle(el).colorScheme),
    'light',
  );
  await at('#theme').click();
  console.log('Verified missing, single-window, zero and stale values, theme and thread changes');

  let layouts = 0;
  for (const mode of ['glow', 'line']) {
    await at('nav [data-look=' + mode + ']').click();
    for (const variant of ['normal', 'max', 'long']) {
      await page.evaluate((variant) => {
        document.querySelector('.model').firstChild.nodeValue =
          variant === 'long' ? 'Model with an extended name ' : 'GPT-6.3 Astra ';
        project({ ...sample, turnSpeed: { userStepIndex: 11 } });
        project(
          variant === 'normal'
            ? sample
            : {
                ...sample,
                contextTokens: 256000,
                cachedIn: 256000,
                generation: { ...sample.generation, tps: 1234.5 },
                quotaGroups: [
                  {
                    buckets: sample.quotaGroups[0].buckets.map((b) => ({
                      ...b,
                      remainingFraction: 1,
                    })),
                  },
                ],
              },
        );
      }, variant);
      const widths = [
        1024, 780, 757, 756, 750, 726, 700, 685, 660, 642, 610, 600, 580, 550, 530, 510, 490, 470,
        443, 430, 410, 405, 375, 360, 320, 780,
      ];
      for (const width of widths) {
        if (variant === 'long' && width < 550) continue;
        await page.setViewportSize({ width, height: 560 });
        await settle();
        const m = await page.evaluate(() => {
          const box = (el) => el.getBoundingClientRect();
          const rect = (selector) => box(document.querySelector(selector));
          const native = [...document.querySelectorAll('#row button')];
          const hud = box(strip.querySelector('.cg-hud'));
          const inside = (el) => {
            const b = box(el);
            return el.contains(
              document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2),
            );
          };
          return {
            native: native.every(inside),
            within:
              !hud.width ||
              (hud.left >= rect('.access').right + 3 && hud.right <= rect('.progress').left - 3),
            sameRow: !hud.width || Math.abs(hud.top + hud.height / 2 - rect('.stop').top - 14) <= 1,
            height: rect('#composer').height,
            input: rect('#composer').width,
            gap: rect('.progress').left - rect('.access').right,
            w: hud.width,
            stage: strip.querySelector('.cg-stage').dataset.fit,
            overflow: document.documentElement.scrollWidth > innerWidth,
          };
        });
        const label = JSON.stringify({ mode, variant, width, ...m });
        assert(m.native && m.within && m.sameRow && !m.overflow && m.height === 98, label);
        if (width === 780 && variant !== 'long') {
          assert.equal(m.input, 736);
          assert.equal((await readings()).length, 5, label);
        }
        layouts++;
      }
    }
  }
  console.log(
    'Verified',
    layouts,
    'footer layouts with two themes, extreme values and longer model names',
  );
  await page.evaluate(() => {
    project(sample);
    project(sample);
  });
  assert.equal(await at('#codex-glance').count(), 1);
  await page.evaluate(() => strip._glanceState.dispose());
  assert.equal(await at('#codex-glance').count(), 0);
  assert.deepEqual(errors, []);
  console.log('Verified cleanup and no external requests');
} finally {
  await browser.close();
}
