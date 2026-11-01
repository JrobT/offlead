import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { LOOPS_PATH } from '../src/features/loops/contract';
import { strings } from '../src/strings';
import { evidence } from './evidence';
import { POSTCODE_FILES, POSTCODE_POINT, routePostcodeFiles } from './postcodeFiles';

const t = strings.goal;
// A London start (never a personal location): Clapham Common.
const LONDON = { latitude: 51.4618, longitude: -0.1384 };

const chip = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });
// The query the goal screen sent, read from the router state in history (the loops screen
// replaced the placeholder that used to print it).
const queryShown = (page: Page) =>
  page.evaluate(
    () =>
      (window.history.state as { usr: unknown }).usr as {
        goal: unknown;
        start: { lat: number; lng: number };
        startSource: string;
      },
  );

/** Dark is for what colour changes (axe); the logic is the same in light (evidence runs take both). */
const lightOnly = (testInfo: TestInfo) =>
  test.skip(
    testInfo.project.name === 'mobile-dark' && !process.env.EVIDENCE_TASK,
    'Not about colour: the light project covers it.',
  );

async function noAxeViolations(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
}

test.describe('goal screen', () => {
  test('no form before a goal is chosen', async ({ page }, testInfo) => {
    await page.goto('/');
    await expect(
      page.getByRole('heading', { level: 1, name: strings.home.greeting }),
    ).toBeVisible();
    await expect(page.getByTestId('teemo')).toBeVisible();
    for (const name of [t.minutes(20), t.minutes(40), t.minutes(60), t.custom]) {
      await expect(chip(page, name)).toBeVisible();
    }
    await expect(page.getByRole('radio', { name: t.timeLabel, exact: true })).toBeChecked();
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await evidence(page, testInfo, 'goal-initial');
    await noAxeViolations(page);

    await page.getByRole('radio', { name: t.stepsLabel, exact: true }).check({ force: true });
    await expect(chip(page, t.stepsAria(5000))).toBeVisible();
    await expect(chip(page, t.minutes(20))).toHaveCount(0);
    await evidence(page, testInfo, 'goal-steps');
  });

  test('custom length is checked before asking for a start', async ({ page }, testInfo) => {
    await page.goto('/');
    await chip(page, t.custom).click();
    const box = page.getByRole('textbox', { name: t.customMinutesLabel });
    await box.fill('500');
    await page.getByRole('button', { name: t.customGo }).click();
    await expect(page.getByText(t.customMinutesError)).toBeVisible();
    await evidence(page, testInfo, 'goal-custom-error');
    await noAxeViolations(page);
  });

  test.describe('location allowed', () => {
    test.use({ geolocation: LONDON, permissions: ['geolocation'] });

    test('a chip takes one fix and opens the loops screen', async ({ page }, testInfo) => {
      lightOnly(testInfo);
      await page.goto('/');
      await chip(page, t.minutes(40)).click();
      await expect(page).toHaveURL(new RegExp(`${LOOPS_PATH}$`));
      const query = await queryShown(page);
      expect(query).toMatchObject({ goal: { kind: 'time', minutes: 40 }, startSource: 'gps' });
      expect(query.start.lat).toBeCloseTo(LONDON.latitude, 3);
      expect(query.start.lng).toBeCloseTo(LONDON.longitude, 3);
    });
  });

  test.describe('location not allowed', () => {
    test('explains first, then offers a postcode when refused', async ({ page }, testInfo) => {
      await page.goto('/');
      await chip(page, t.minutes(20)).click();
      await expect(page.getByRole('heading', { name: t.explainerTitle })).toBeVisible();
      await expect(page.getByText(t.explainerBody)).toBeVisible();
      await evidence(page, testInfo, 'goal-explainer');
      await noAxeViolations(page);

      await page.getByRole('button', { name: t.explainerAllow }).click();
      await expect(page.getByText(strings.location.refused)).toBeVisible();
      const field = page.getByRole('textbox', { name: t.postcodeLabel });
      await expect(field).toBeFocused();
      await evidence(page, testInfo, 'goal-postcode');
      await noAxeViolations(page);
    });

    test('an invalid postcode shows an inline error', async ({ page }, testInfo) => {
      // ZZ is no postcode area: refused without a request, or (no built data) on a 404.
      await routePostcodeFiles(page);
      await page.goto('/');
      await chip(page, t.minutes(20)).click();
      await page.getByRole('button', { name: t.explainerPostcode }).click();
      const field = page.getByRole('textbox', { name: t.postcodeLabel });
      await field.fill('ZZ9 9ZZ');
      await page.getByRole('button', { name: t.postcodeGo }).click();
      await expect(page.getByText(t.postcodeInvalid)).toBeVisible();
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      await expect(page).not.toHaveURL(new RegExp(LOOPS_PATH));
      await evidence(page, testInfo, 'goal-postcode-error');
      await noAxeViolations(page);
    });

    test('something that is not a postcode is refused before any request', async ({
      page,
    }, testInfo) => {
      lightOnly(testInfo);
      const asked: string[] = [];
      await page.route(POSTCODE_FILES, (route) => {
        asked.push(route.request().url());
        return route.abort();
      });
      await page.goto('/');
      await chip(page, t.minutes(20)).click();
      await page.getByRole('button', { name: t.explainerPostcode }).click();
      await page.getByRole('textbox', { name: t.postcodeLabel }).fill('not a postcode');
      await page.getByRole('button', { name: t.postcodeGo }).click();
      await expect(page.getByText(t.postcodeInvalid)).toBeVisible();
      expect(asked).toEqual([]);
    });

    test('a valid postcode is looked up on the phone and opens the loops screen', async ({
      page,
    }, testInfo) => {
      lightOnly(testInfo);
      const asked: string[] = [];
      page.on('request', (request) => asked.push(request.url()));
      await routePostcodeFiles(page);
      await page.goto('/');
      const origin = new URL(page.url()).origin;
      await chip(page, t.minutes(60)).click();
      await page.getByRole('button', { name: t.explainerPostcode }).click();
      await page.getByRole('textbox', { name: t.postcodeLabel }).fill('sw1a 1aa');
      await evidence(page, testInfo, 'goal-postcode-filled');
      await page.getByRole('button', { name: t.postcodeGo }).click();
      await expect(page).toHaveURL(new RegExp(`${LOOPS_PATH}$`));
      // Only the area's file, from our own site: the postcode itself goes nowhere.
      const files = asked.filter((url) => url.includes('/pc/'));
      expect(files).toHaveLength(1);
      expect(files[0]).toMatch(new RegExp(`^${origin}/pc/[^/]+/SW\\.json$`));
      // The postcode's parts as whole words: a Vite dependency hash such as `v=021aa913` has
      // "1aa" inside it, which failed CI on a random hash.
      const postcodeInUrl = /sw1a(%20|\+|\s)?1aa|(^|[^a-z0-9])1aa([^a-z0-9]|$)|postcodes\.io/i;
      expect(asked.filter((url) => postcodeInUrl.test(url))).toEqual([]);
      expect(postcodeInUrl.test('http://localhost:5173/x.js?v=021aa913')).toBe(false);
      expect(postcodeInUrl.test('https://example.com/?q=SW1A%201AA')).toBe(true);
      expect(await queryShown(page)).toEqual({
        goal: { kind: 'time', minutes: 60 },
        start: POSTCODE_POINT,
        startSource: 'postcode',
      });
    });
  });

  // The founder's A15 runs Android font scale 1.3 (checkpoint C, C10). Android scales the root
  // font size, so a percentage on <html> is the same thing for our rem-based layout.
  for (const scale of [130, 200]) {
    test(`at ${scale}% text the heading stays short and the chips stay on screen`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: 360, height: 740 });
      await page.goto('/');
      await page.evaluate((percent) => {
        document.documentElement.style.fontSize = `${percent}%`;
      }, scale);
      await page.evaluate(() => document.fonts.ready);

      const heading = page.getByRole('heading', { level: 1, name: strings.home.greeting });
      const lines = await heading.evaluate((el) => {
        const lineHeight = parseFloat(getComputedStyle(el).lineHeight);
        return Math.round(el.getBoundingClientRect().height / lineHeight);
      });
      // display-l since X3 (finding 7): three lines at large text, the chips still on screen.
      expect(lines).toBeLessThanOrEqual(3);

      // Every chip is inside the first screen: nothing has to be scrolled to.
      for (const name of [t.minutes(20), t.minutes(40), t.minutes(60), t.custom]) {
        const box = await chip(page, name).boundingBox();
        expect(box, name).not.toBeNull();
        expect(box!.y + box!.height, name).toBeLessThanOrEqual(740);
        expect(box!.x + box!.width, name).toBeLessThanOrEqual(360);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        360,
      );
      await evidence(page, testInfo, `goal-text-${scale}`);
      await noAxeViolations(page);
    });
  }

  test('the last goal is remembered after a reload', async ({ page }, testInfo) => {
    lightOnly(testInfo);
    await page.goto('/');
    await page.getByRole('radio', { name: t.stepsLabel, exact: true }).check({ force: true });
    await chip(page, t.stepsAria(8000)).click();
    await expect(page.getByRole('heading', { name: t.explainerTitle })).toBeVisible();
    // The goal is saved as soon as it is chosen; wait for the row before reloading.
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            new Promise<unknown>((resolve) => {
              const open = indexedDB.open('offlead');
              open.onerror = () => resolve(undefined);
              open.onsuccess = () => {
                const get = open.result.transaction('settings').objectStore('settings').get('app');
                get.onsuccess = () => {
                  open.result.close();
                  resolve((get.result as { lastGoal?: unknown } | undefined)?.lastGoal);
                };
                get.onerror = () => resolve(undefined);
              };
            }),
        ),
      )
      .toEqual({ kind: 'steps', steps: 8000 });

    await page.reload();
    await expect(page.getByRole('radio', { name: t.stepsLabel, exact: true })).toBeChecked();
    await expect(chip(page, t.stepsAria(8000))).toBeChecked();
    // Remembered, but nothing opens until a chip is tapped.
    await expect(page.getByRole('heading', { name: t.explainerTitle })).toHaveCount(0);
    await evidence(page, testInfo, 'goal-remembered');
  });

  test('fits a 360 px wide phone, with large steps and the postcode field', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/');
    await page.getByRole('radio', { name: t.stepsLabel, exact: true }).check({ force: true });
    await chip(page, t.stepsAria(5000)).click();
    await page.getByRole('button', { name: t.explainerPostcode }).click();
    await expect(page.getByRole('textbox', { name: t.postcodeLabel })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await evidence(page, testInfo, 'goal-360');
    await noAxeViolations(page);
  });
});
