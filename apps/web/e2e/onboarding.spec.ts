// T34: the first-run intro and the fuller Walk screen (SPEC J1 step 1, DESIGN.md §7 and §9).
//
// A first visit opens on the intro (what Offlead does, the privacy line, the location
// explainer), skippable and shown once; a return visit opens on Walk with Teemo on the
// illustrated map. Both pass axe in mobile-light and mobile-dark (playwright.config.ts runs this
// spec in both). The config starts every test as a return visit; the first-visit tests clear it.
// The text-size checks (130% and 200%, at 375 and 320 px) run in light only: layout does not
// depend on the theme (evidence runs take both).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { LOOPS_PATH } from '../src/features/loops/contract';
import { INTRO_PATH, INTRO_SEEN_KEY } from '../src/features/walk/intro';
import { strings } from '../src/strings';
import { evidence } from './evidence';

const t = strings.intro;
const g = strings.goal;
// A London start (never a personal location): Clapham Common.
const LONDON = { latitude: 51.4618, longitude: -0.1384 };
const FIRST_VISIT = { cookies: [], origins: [] };
const EVIDENCE = Boolean(process.env.EVIDENCE_TASK);

const h1 = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });
const chip = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });
const tabBar = (page: Page) => page.getByRole('navigation', { name: strings.nav.label });

/** The loop draws itself and a step slides in: finish both so a picture shows the end state. */
async function settle(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    document.getAnimations().forEach((a) => a.finish());
  });
}

async function noAxeViolations(page: Page) {
  await settle(page);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  if (!EVIDENCE) return;
  await settle(page);
  await evidence(page, testInfo, name);
}

/** Nothing on the page is wider than the screen (WCAG 1.4.10 reflow). */
async function noSideScroll(page: Page) {
  await settle(page); // a step slides in from 24 px to the right
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    const wide = [...document.querySelectorAll<HTMLElement>('main *:not(svg *)')].filter(
      (el) => el.getBoundingClientRect().right > root.clientWidth + 1,
    );
    return { page: root.scrollWidth - root.clientWidth, wide: wide.map((el) => el.outerHTML) };
  });
  expect(overflow.page).toBeLessThanOrEqual(0);
  expect(overflow.wide).toEqual([]);
}

test.describe('first visit', () => {
  test.use({ storageState: FIRST_VISIT });

  test('the intro shows once, then Walk; a postcode choice opens the postcode field', async ({
    page,
  }, testInfo) => {
    await page.goto('/');
    await expect(page).toHaveURL(new RegExp(`${INTRO_PATH}$`));
    await expect(tabBar(page)).toHaveCount(0);

    await test.step('step 1: what Offlead does, with Teemo', async () => {
      await expect(h1(page, t.whatTitle)).toBeVisible();
      await expect(page.getByText(t.whatBody)).toBeVisible();
      await expect(page.getByTestId('teemo')).toBeVisible();
      await expect(page.getByTestId('home-map')).toHaveAttribute('data-variant', 'loop');
      await expect(page.getByText(t.step(1, 3))).toBeAttached();
      await shot(page, testInfo, 'intro-1-what');
      await noAxeViolations(page);
    });

    await test.step('step 2: the privacy line', async () => {
      await page.getByRole('button', { name: t.next }).click();
      await expect(h1(page, t.privacyTitle)).toBeFocused();
      await expect(page.getByText(t.privacyBody)).toBeVisible();
      await expect(page.getByTestId('home-map')).toHaveAttribute('data-variant', 'square');
      await shot(page, testInfo, 'intro-2-privacy');
      await noAxeViolations(page);
    });

    await test.step('step 3: the location explainer', async () => {
      await page.getByRole('button', { name: t.next }).click();
      await expect(h1(page, g.explainerTitle)).toBeFocused();
      await expect(page.getByText(g.explainerBody)).toBeVisible();
      await expect(page.getByRole('button', { name: t.next })).toHaveCount(0);
      await shot(page, testInfo, 'intro-3-location');
      await noAxeViolations(page);
    });

    await test.step('"Type a postcode instead" lands on Walk', async () => {
      await page.getByRole('button', { name: g.explainerPostcode }).click();
      await expect(page).toHaveURL(/\/$/);
      await expect(h1(page, strings.home.greeting)).toBeVisible();
      await expect(tabBar(page)).toBeVisible();
      expect(await page.evaluate((key) => localStorage.getItem(key), INTRO_SEEN_KEY)).toBe('1');
    });

    await test.step('a chip opens the postcode field without asking about location again', async () => {
      await chip(page, g.minutes(20)).click();
      await expect(page.getByText(strings.location.refused)).toBeVisible();
      await expect(page.getByRole('textbox', { name: g.postcodeLabel })).toBeFocused();
      await expect(page.getByText(g.explainerTitle)).toHaveCount(0);
      await shot(page, testInfo, 'home-after-intro-postcode');
    });

    await test.step('the next launch opens on Walk', async () => {
      await page.reload();
      await expect(page).toHaveURL(/\/$/);
      await expect(h1(page, strings.home.greeting)).toBeVisible();
      await expect(page.getByText(t.whatTitle)).toHaveCount(0);
    });
  });

  test('Skip goes straight to Walk and the intro never comes back', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: t.skip }).click();
    await expect(h1(page, strings.home.greeting)).toBeVisible();
    await page.goto('/');
    await expect(h1(page, strings.home.greeting)).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
  });

  test.describe('location allowed in the intro', () => {
    test.use({ geolocation: LONDON, permissions: ['geolocation'] });

    test('"Use my location" goes home, and a chip then goes straight to loops', async ({
      page,
    }, testInfo) => {
      test.skip(testInfo.project.name !== 'mobile-light', 'behaviour, not looks: light only');
      await page.goto('/');
      await page.getByRole('button', { name: t.next }).click();
      await page.getByRole('button', { name: t.next }).click();
      await page.getByRole('button', { name: g.explainerAllow }).click();
      await expect(h1(page, strings.home.greeting)).toBeVisible();
      await chip(page, g.minutes(40)).click();
      await expect(page).toHaveURL(new RegExp(`${LOOPS_PATH}$`));
    });
  });
});

test.describe('return visit', () => {
  test('Walk opens at once: Teemo on the map, the chips and the privacy line', async ({
    page,
  }, testInfo) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/$/);
    await expect(h1(page, strings.home.greeting)).toBeVisible();
    const map = page.getByTestId('home-map');
    await expect(map).toBeVisible();
    await expect(map.getByTestId('teemo')).toBeVisible();
    for (const name of [g.minutes(20), g.minutes(40), g.minutes(60), g.custom]) {
      await expect(chip(page, name)).toBeVisible();
    }
    await expect(page.getByText(strings.home.privacy)).toBeVisible();

    // The map takes the height the controls leave: on this phone it reaches its 360 px cap, and
    // the chips and the privacy line stay on screen above the tab bar.
    const box = await map.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(176);
    expect(box?.height).toBeLessThanOrEqual(360);
    const privacy = await page.getByText(strings.home.privacy).boundingBox();
    const bar = await tabBar(page).boundingBox();
    expect((privacy?.y ?? 0) + (privacy?.height ?? 0)).toBeLessThanOrEqual(bar?.y ?? 0);

    await shot(page, testInfo, 'home-return');
    await noAxeViolations(page);

    // Choosing a goal swaps the privacy line for the explainer, and the map makes room.
    await chip(page, g.minutes(40)).click();
    await expect(page.getByText(g.explainerBody)).toBeVisible();
    await expect(page.getByText(strings.home.privacy)).toHaveCount(0);
    await expect(page.getByRole('button', { name: g.explainerAllow })).toBeInViewport();
    await shot(page, testInfo, 'home-explainer');
    await noAxeViolations(page);
  });
});

test.describe('large text', () => {
  const SIZES = [
    { scale: 130, width: 375, height: 740 },
    { scale: 200, width: 375, height: 740 },
    { scale: 200, width: 320, height: 568 },
  ] as const;

  for (const { scale, width, height } of SIZES) {
    test.describe(`${scale}% at ${width} px`, () => {
      test.use({ storageState: FIRST_VISIT, viewport: { width, height } });

      test(`${scale}% text at ${width} px: intro and Walk reflow, every control reachable`, async ({
        page,
      }, testInfo) => {
        const project = testInfo.project.name;
        test.skip(
          project !== 'mobile-light' && !(EVIDENCE && project === 'mobile-dark'),
          'layout does not depend on the theme',
        );
        const tag = `${scale}-${width}`;
        await page.goto('/');
        await page.addStyleTag({ content: `html { font-size: ${scale}% !important; }` });
        await expect(h1(page, t.whatTitle)).toBeVisible();
        await noSideScroll(page);
        await shot(page, testInfo, `intro-1-text-${tag}`);
        await page.getByRole('button', { name: t.next }).click();
        await expect(h1(page, t.privacyTitle)).toBeFocused();
        await page.getByRole('button', { name: t.next }).click();
        await expect(h1(page, g.explainerTitle)).toBeFocused();
        await noSideScroll(page);
        const postcode = page.getByRole('button', { name: g.explainerPostcode });
        await postcode.scrollIntoViewIfNeeded();
        await expect(postcode).toBeInViewport();
        await shot(page, testInfo, `intro-3-text-${tag}`);
        await postcode.click();

        await expect(h1(page, strings.home.greeting)).toBeVisible();
        await noSideScroll(page);
        await expect(page.getByTestId('home-map')).toBeVisible();
        await shot(page, testInfo, `home-text-${tag}`);
        // The chips wrap and stay reachable by scrolling; each one is whole and tappable.
        const custom = chip(page, g.custom);
        await custom.scrollIntoViewIfNeeded();
        await expect(custom).toBeInViewport({ ratio: 1 });
        await chip(page, g.minutes(20)).click();
        await expect(page.getByRole('textbox', { name: g.postcodeLabel })).toBeFocused();
        await noSideScroll(page);
      });
    });
  }
});
