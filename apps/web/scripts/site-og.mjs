// Renders site/og.html to public/landing/og.png (1200 x 630) with the repo's Playwright.
// Run from apps/web: `node scripts/site-og.mjs`. The PNG is committed; only re-run when
// the design or the copy changes.
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../site/og.html', import.meta.url));
const target = fileURLToPath(new URL('../public/landing/og.png', import.meta.url));

const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 630 },
    colorScheme: 'light',
  });
  await page.goto(`file://${source}`);
  await page.evaluate('document.fonts.ready');
  await page.screenshot({ path: target, type: 'png' });
} finally {
  await browser.close();
}
console.log(`wrote ${target}`);
