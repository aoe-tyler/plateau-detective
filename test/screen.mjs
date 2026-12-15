import { chromium } from 'playwright-core';
import { strict as assert } from 'node:assert';
import { fileURLToPath } from 'node:url';

export async function withBrowser(origin, test) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const issues = [];
  try {
    const context = await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block' });
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      issues.push('External request blocked');
      return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => issues.push(error.name));
    page.setDefaultTimeout(5000);
    await test(page);
    assert.deepEqual(issues, []);
    console.log('Page exceptions = 0, external requests = 0');
  } finally {
    await browser.close();
    assert.equal(browser.isConnected(), false);
  }
}

export async function capture(page, prefix) {
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 800 });
    await page.evaluate(() => window.scrollTo(0, 0));
    const metrics = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - innerWidth,
      firstReviewY: Math.round(document.getElementById('review').getBoundingClientRect().top),
      heatTarget: Math.round(document.querySelector('.cell').getBoundingClientRect().height),
      trend: document.getElementById('stat-value').textContent,
      red: document.querySelectorAll('#marks .is-flagged').length,
      heat: document.querySelectorAll('#heat-grid .cell').length,
    }));
    console.log(prefix, width, JSON.stringify(metrics));
    assert.equal(metrics.overflow, 0);
    if ([1440, 320].includes(width)) {
      const path = fileURLToPath(new URL('../evidence/' + prefix + '-' + width + '.png', import.meta.url));
      await page.screenshot({ path, fullPage: true, animations: 'disabled' });
    }
  }
}
