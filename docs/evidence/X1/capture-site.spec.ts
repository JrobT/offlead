// X1 capture: the brand site after the fixes (first screen and the footer, 375 px and 1440 px,
// light and dark). Copy to apps/web/e2e/x1-site.spec.ts (untracked), build the brand site
// (`pnpm exec vite build --config vite.brand.config.ts --outDir /tmp/x1-site`), serve it with
// `vite preview --config vite.brand.config.ts --outDir /tmp/x1-site --port 5193`, then run:
// pnpm exec playwright test x1-site --project=mobile-light --workers=1
import { test } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const base = 'http://localhost:5193';
const outDir = path.resolve(import.meta.dirname, '../../../docs/evidence/X1/site');
test.setTimeout(120_000);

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
      await page.waitForTimeout(2500);
      await writeFile(path.join(outDir, `hero-${size.name}-${theme}.png`), await page.screenshot());
      await page.locator('.origin').scrollIntoViewIfNeeded();
      await page.waitForTimeout(1500);
      await writeFile(
        path.join(outDir, `footer-${size.name}-${theme}.png`),
        await page.screenshot(),
      );
    });
  }
}
