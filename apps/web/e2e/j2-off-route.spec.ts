import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { evidence } from './evidence';

// J2 (off route), against /dev/off-route: the nudge states with a fake lookup.
// The full walking flow is wired at merge. London fixtures only.

const isReduced = (t: TestInfo) => t.project.name === 'mobile-reduced-motion';
const isDesktop = (t: TestInfo) => t.project.name === 'desktop-light';

test.beforeEach(async ({ page }, testInfo) => {
  if (!isDesktop(testInfo)) await page.setViewportSize({ width: 375, height: 740 });
});

const open = async (page: Page, state: string, query = '') => {
  await page.goto(`/dev/off-route?state=${state}${query}`);
  await expect(page.getByRole('heading', { name: 'Off-route nudge' })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
};
const nudge = (page: Page) => page.getByTestId('off-route-nudge');

async function noOverflow(page: Page) {
  const bad = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(bad).toBeLessThanOrEqual(0);
  const clipped = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid=off-route-nudge] *')]
      .filter((el) => el.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
      .map((el) => el.tagName),
  );
  expect(clipped).toEqual([]);
}

test('on route shows nothing', async ({ page }) => {
  await open(page, 'on');
  await expect(nudge(page)).toHaveCount(0);
});

test('the nudge: arrow at the bearing, one haptic, one announcement', async ({
  page,
}, testInfo) => {
  await open(page, 'nudge', '&bearing=135');
  await expect(nudge(page)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Back this way' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Back this way: south-east' })).toBeVisible();
  await expect(page.getByTestId('off-route-live')).toHaveText(/You are off the route/);
  await expect(page.getByTestId('buzzes')).toHaveText('1');
  await expect(page.getByRole('button', { name: 'Find a way home from here' })).toHaveCount(0);
  await evidence(page, testInfo, 'j2-nudge');
});

test('the offer, loading, then the way home, then dismiss', async ({ page }, testInfo) => {
  await open(page, 'offer');
  await evidence(page, testInfo, 'j2-offer');
  await page.getByRole('button', { name: 'Find a way home from here' }).click();
  await expect(page.getByText('Finding a way home…').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Heading home' })).toBeVisible();
  // The card shows it; the live region (outside the card) says it, so look inside the card.
  await expect(nudge(page).getByText('1.2 km to the start. We’re still recording.')).toBeVisible();
  await expect(page.getByTestId('off-route-live')).toHaveText(
    /Heading home\. 1\.2 km to the start/,
  );
  await evidence(page, testInfo, 'j2-active');
  await page.getByRole('button', { name: 'Back to the loop' }).click();
  await expect(nudge(page)).toHaveCount(0);
});

test('a failed lookup says so plainly and retry works', async ({ page }, testInfo) => {
  await open(page, 'offer');
  await page.getByLabel('Make the next lookup fail').check();
  await page.getByRole('button', { name: 'Find a way home from here' }).click();
  await expect(page.getByRole('alert')).toContainText('Couldn’t find a way home just now');
  await evidence(page, testInfo, 'j2-error');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Heading home' })).toBeVisible();
});

test('the way-home offer is announced, once, by the live region that was already there (S6)', async ({
  page,
}) => {
  await open(page, 'offer');
  await expect(page.getByTestId('off-route-live')).toContainText('You can find a way home');
});

test('"Not now" closes the offer', async ({ page }) => {
  await open(page, 'offer');
  await page.getByRole('button', { name: 'Not now' }).click();
  await expect(nudge(page)).toHaveCount(0);
});

test('reduced motion: the card appears without sliding', async ({ page }, testInfo) => {
  test.skip(!isReduced(testInfo), 'reduced-motion project only');
  await open(page, 'nudge');
  const transform = await nudge(page).evaluate((el) => getComputedStyle(el).transform);
  expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(transform);
});

for (const state of ['nudge', 'offer', 'loading', 'active', 'error']) {
  test(`${state}: no axe violations, nothing overflows at 130% text`, async ({
    page,
  }, testInfo) => {
    await open(page, state);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
    await page.addStyleTag({ content: 'html { font-size: 130% !important; }' });
    await page.evaluate(() => document.fonts.ready);
    await noOverflow(page);
    if (state === 'offer') await evidence(page, testInfo, 'j2-offer-130');
  });
}
