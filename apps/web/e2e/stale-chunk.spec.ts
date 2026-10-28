import { expect, test } from '@playwright/test';

// A tab opened before a deploy asks for chunks the deploy removed; Pages' SPA fallback
// answers with index.html as text/html and the browser refuses the module. The app should
// reload once and recover, and never loop. Here the Walks chunk is "missing" on the first
// request only (the "new deploy" serves it on the reload).
test('a missing lazy chunk (text/html) reloads the page once and recovers', async ({ page }) => {
  let chunkRequests = 0;
  let documentRequests = 0;
  await page.route(/WalksScreen/, async (route) => {
    chunkRequests++;
    if (chunkRequests === 1) {
      await route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html>' });
    } else {
      await route.continue();
    }
  });
  page.on('request', (r) => {
    if (r.isNavigationRequest()) documentRequests++;
  });

  await page.goto('/');
  // Warm-up preloads can fetch the chunk first; either way the stale response is the first one.
  await page.getByRole('link', { name: 'Walks' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Walks' })).toBeVisible();
  expect(documentRequests).toBe(2);
  expect(
    await page.evaluate(() => sessionStorage.getItem('offlead:chunk-reload-at')),
  ).not.toBeNull();
});
