import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// T27: the landing page and the legal pages. The landing page and the static legal pages
// are indexable; every app route (the SPA shell, including the in-app legal routes when
// served by the dev server) is noindex. Both themes run through axe.

const robots = (page: Page) => page.locator('meta[name="robots"]').getAttribute('content');

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} theme`, () => {
    test.use({ colorScheme: scheme });

    // One test per theme, not one per page: each page costs a page load and an axe run, and
    // a test of its own costs a browser context on top.
    test('axe is clean on every public page', async ({ page }) => {
      for (const path of ['/landing/', '/privacy/', '/terms/', '/privacy', '/settings']) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 }), path).toBeVisible();
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(results.violations, path).toEqual([]);
      }
    });
  });
}

test('the landing page is indexable, complete', async ({ page }) => {
  await page.goto('/landing/');
  await expect(page).toHaveTitle(/Offlead/);
  expect(await robots(page)).toContain('index');
  expect(await robots(page)).not.toContain('noindex');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/landing\/$/);
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /og\.png$/);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /.{50,}/);
  const image = await page.request.get('/landing/og.png');
  expect(image.headers()['content-type']).toBe('image/png');
});

test('the app shell is noindex, so every app route is', async ({ page }) => {
  for (const path of ['/', '/settings', '/walks']) {
    await page.goto(path);
    expect(await robots(page), path).toContain('noindex');
  }
});

test('the static legal pages are indexable, dated, and no longer drafts', async ({ page }) => {
  for (const path of ['/privacy/', '/terms/']) {
    await page.goto(path);
    expect(await robots(page), path).toBe('index, follow');
    await expect(page.locator('.meta')).toContainText('30 October 2026');
    await expect(page.locator('mark')).toHaveCount(0);
    await expect(page.getByText('Draft for review')).toHaveCount(0);
  }
});

test('sitemap.xml lists only public pages and robots.txt points at it', async ({ page }) => {
  const sitemap = await (await page.request.get('/sitemap.xml')).text();
  expect([...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => new URL(m[1]!).pathname)).toEqual([
    '/landing/',
    '/privacy/',
    '/terms/',
  ]);
  expect(await (await page.request.get('/robots.txt')).text()).toContain('Sitemap:');
});

test('Settings links reach the in-app legal routes, not NotFound', async ({ page }) => {
  await page.goto('/settings');
  await page.getByRole('link', { name: 'Privacy policy' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible();
  await page.goBack();
  await page.getByRole('link', { name: 'Terms' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Terms of use' })).toBeVisible();
});

test('the landing page has one h1, valid structured data and working internal links', async ({
  page,
}) => {
  await page.goto('/landing/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  const ld = JSON.parse(
    (await page.locator('script[type="application/ld+json"]').textContent()) ?? '',
  );
  expect(ld['@type']).toBe('SoftwareApplication');
  for (const href of await page
    .locator('a[href^="/"]')
    .evaluateAll((a) => a.map((el) => el.getAttribute('href') ?? ''))) {
    expect((await page.request.get(href)).status(), href).toBe(200);
  }
});
