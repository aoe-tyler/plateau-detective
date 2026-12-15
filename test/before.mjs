import { withBrowser, capture } from './screen.mjs';
await withBrowser('null', async (page) => {
  await page.goto(new URL('../../hevy-labs-prototype/index.html', import.meta.url).href);
  await capture(page, 'before');
  await page.locator('#plan-items input').first().check();
  await page.click('#review');
  console.log(
    'Before: visible payloads before confirmation =',
    await page.locator('dialog pre:visible').count()
  );
  await page.keyboard.press('Escape');
});
