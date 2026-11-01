import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// Offlead Unlock accessibility: the paywall modal and the lock chips, as the free app (the fake
// billing adapter starts locked). axe runs in the light and dark projects.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('offlead.billing.fake', 'locked'));
});

async function openPaywallFromSettings(page: Page) {
  await page.goto('/settings');
  const chip = page.getByTestId('lock-chip').first();
  await expect(chip).toBeVisible();
  await chip.focus();
  await chip.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Offlead Unlock' });
  await expect(dialog).toBeVisible();
  return { chip, dialog };
}

test('the paywall has no axe violations', async ({ page }) => {
  const { dialog } = await openPaywallFromSettings(page);
  // Let the enter animation finish so contrast is measured on settled colours.
  await page.waitForTimeout(1200);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  await expect(dialog).toBeVisible();
});

test('the paywall keeps focus inside, closes on Escape and returns focus to the chip', async ({
  page,
}) => {
  const { chip, dialog } = await openPaywallFromSettings(page);
  const inside = () => dialog.evaluate((d) => d.contains(document.activeElement));
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    expect(await inside()).toBe(true);
  }
  await page.keyboard.press('Shift+Tab');
  expect(await inside()).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(chip).toBeFocused();
});

test('the paywall and the lock chips fit at 200% text on a 375 px screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.addInitScript(() => {
    document.documentElement.style.fontSize = '200%';
  });
  const { dialog } = await openPaywallFromSettings(page);
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  // The close and buy buttons stay reachable by scrolling the dialog.
  await expect(dialog.getByRole('button', { name: 'Not now' })).toBeAttached();
  const box = await dialog.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 375).toBe(true);
});

test('a lock chip is at least 44 px tall and wide', async ({ page }) => {
  await page.goto('/settings');
  const box = await page.getByTestId('lock-chip').first().boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
  expect(box?.width).toBeGreaterThanOrEqual(44);
});

test('after a purchase the sheet stays, focus is on the status line, and it has no axe violations', async ({
  page,
}) => {
  const { dialog } = await openPaywallFromSettings(page);
  await dialog.getByRole('button', { name: /^Unlock for / }).click();
  const status = dialog.getByRole('status');
  await expect(status).toContainText('Unlocked');
  await expect(status).toBeFocused();
  // It used to close by itself after 1.2 s, which a screen reader may not have finished reading.
  await page.waitForTimeout(3000);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Tab');
  expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();
});
