// X0 capture: the brand site (apps/web/brand, served at offlead.uk) at 375 px and desktop, light
// and dark, scrolled in viewport-sized steps (the page is a scroll-driven 3D story, so a single
// full-page picture would not show it). Evidence only; nothing in the site changes.
//
// Copy to apps/web/e2e/x0-site.spec.ts (untracked), start the site with
//   pnpm exec vite --config vite.brand.config.ts --port 5191
// and run: pnpm exec playwright test x0-site --project=mobile-light --workers=1
import { test } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const base = 'http://localhost:5191';
const outDir = path.resolve(import.meta.dirname, '../../../docs/evidence/X0/site');
test.setTimeout(240_000);

const SIZES = [
  { name: '375', width: 375, height: 812, dsf: 2 },
  { name: '1440', width: 1440, height: 900, dsf: 1 },
] as const;

for (const size of SIZES) {
  for (const theme of ['light', 'dark'] as const) {
    test(`site ${size.name} ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.emulateMedia({ colorScheme: theme });
      await mkdir(outDir, { recursive: true });
      await page.goto(base + '/', { waitUntil: 'load' });
      await page.waitForTimeout(3000);
      const total = await page.evaluate(() => document.documentElement.scrollHeight);
      const steps = Math.min(Math.ceil(total / size.height), 14);
      for (let i = 0; i < steps; i++) {
        await page.evaluate((y) => window.scrollTo(0, y), i * size.height);
        await page.waitForTimeout(1200);
        const body = await page.screenshot();
        await writeFile(
          path.join(outDir, `home-${size.name}-${theme}-${String(i + 1).padStart(2, '0')}.png`),
          body,
        );
      }
      await writeFile(
        path.join(outDir, `home-${size.name}-${theme}-height.txt`),
        `scrollHeight ${total}, ${steps} shots of ${size.height}px\n`,
      );
      for (const route of ['/privacy/', '/terms/']) {
        await page.goto(base + route);
        await page.waitForTimeout(800);
        await writeFile(
          path.join(outDir, `${route.replaceAll('/', '')}-${size.name}-${theme}.png`),
          await page.screenshot({ fullPage: true }),
        );
      }
    });
  }
}
