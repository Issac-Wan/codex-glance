import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';

export async function openPreview(scale = 1) {
  const browser = await chromium.launch({
    ...(process.env.CHROME_PATH
      ? { executablePath: process.env.CHROME_PATH }
      : { channel: 'chrome' }),
    headless: true,
    args: ['--disable-lcd-text', '--font-render-hinting=none', '--force-color-profile=srgb'],
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 860, height: 560 },
      deviceScaleFactor: scale,
      reducedMotion: 'reduce',
      colorScheme: 'dark',
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.route(/^https?:/, (route) => {
      errors.push('Unexpected external request');
      return route.abort();
    });
    await page.goto(new URL('../docs/preview.html', import.meta.url).href);
    await page.evaluate(() => document.fonts.ready);
    if (errors.length) throw Error(errors.join('; '));
    await page.locator('.cg-cache').waitFor({ state: 'visible', timeout: 3000 });
    return {
      browser,
      page,
      errors,
      dir: fileURLToPath(new URL('../docs/images/', import.meta.url)),
    };
  } catch (error) {
    await browser.close();
    throw error;
  }
}
