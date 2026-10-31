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

// A1: at 200% text the header ("offlead", Privacy, Terms) ran 14 px off a 375 px screen, and a
// long word in a heading pushed the in-app terms 4 px sideways at 320 px (WCAG 1.4.10).
test('no page scrolls sideways at 200% text on a 320 px phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  for (const path of ['/landing/', '/privacy/', '/terms/', '/terms']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 }), path).toBeVisible();
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: path })
      .toBe(320);
  }
});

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
    await expect(page.locator('.meta')).toContainText('31 October 2026');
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

// B1: "Offlead is made by" and the PropaApps mark close Settings, the in-app legal pages and the
// three static pages. The mark is one image named PropaApps (so a screen reader says it once),
// quiet (not a link), drawn in rem so it follows the text size, and asks for nothing.
const MAKER_PAGES = ['/landing/', '/privacy/', '/terms/', '/privacy', '/terms', '/settings'];

test('the maker line closes every public page and Settings, naming PropaApps once', async ({
  page,
}) => {
  for (const path of MAKER_PAGES) {
    await page.goto(path);
    const mark = page.getByRole('img', { name: 'PropaApps' });
    await expect(mark, path).toHaveCount(1);
    await mark.scrollIntoViewIfNeeded();
    await expect(mark, path).toBeVisible();
    await expect(mark.locator('xpath=..'), path).toHaveText('Offlead is made by');
    await expect(page.locator('a:has([aria-label="PropaApps"])'), path).toHaveCount(0);
    const box = await mark.boundingBox();
    expect(box?.height, path).toBeCloseTo(20, 0);
  }
});

test('the mark grows with the text size, to 130% and 200%', async ({ page }) => {
  for (const path of ['/landing/', '/privacy', '/settings']) {
    for (const [percent, height] of [
      [130, 26],
      [200, 40],
    ] as const) {
      await page.goto(path);
      await page.addStyleTag({ content: `html { font-size: ${percent}% !important; }` });
      const mark = page.getByRole('img', { name: 'PropaApps' });
      await mark.scrollIntoViewIfNeeded();
      const box = await mark.boundingBox();
      expect(box?.height, `${path} at ${percent}%`).toBeCloseTo(height, 0);
      // Nothing scrolls sideways at the larger sizes.
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
        `${path} at ${percent}%`,
      ).toBeLessThanOrEqual(0);
    }
  }
});

test('the static pages ask for nothing from another origin, mark included', async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const foreign: string[] = [];
  page.on('request', (request) => {
    const url = request.url();
    if (!url.startsWith(origin) && !url.startsWith('data:') && !url.startsWith('blob:')) {
      foreign.push(url);
    }
  });
  for (const path of ['/landing/', '/privacy/', '/terms/']) {
    await page.goto(path);
    await expect(page.getByRole('img', { name: 'PropaApps' })).toHaveCount(1);
  }
  expect(foreign).toEqual([]);
});
