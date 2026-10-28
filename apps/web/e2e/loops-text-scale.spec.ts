// The loops screen at the sizes of the founder's phone (Checkpoint C): a Samsung A15 at font
// scale 1.3, and at the 200% DESIGN.md §2 tests to. C1-C4 in tasks/plan.md:
//   C1  the half sheet is sized to the card: the card is whole, its badges clear of the buttons,
//       and distance and time sit side by side;
//   C2  the first loop is framed above the sheet, and again after the sheet snaps;
//   C3  the credits are an "i" that opens a small panel, clear of Back, also at the full snap;
//   C4  once the loop has been panned away, a re-centre button brings it back.
//
// Text is scaled the way shell.spec.ts does it, with the root font size. Everything waits on the
// app's own signals (data attributes on [data-testid=loop-options], `data-route-box` for where the
// loop is on the screen), and geometry is read in `toPass` blocks, so a slow runner only makes
// them wait longer. Phone-sized projects, light only, to keep the map loads down on CI's 2 vCPUs;
// the screenshots (EVIDENCE_TASK) run in light and dark.
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { LOOPS_PATH } from '../src/features/loops/contract';
import { loopStrings } from '../src/features/loops/loopStrings';
import { strings } from '../src/strings';
import { stubBasemap } from './map-support';

// A London start (never a personal location): Clapham Common.
const LONDON = { latitude: 51.4618, longitude: -0.1384 };
test.use({ geolocation: LONDON, permissions: ['geolocation'] });

const SCALES = [130, 200] as const;
type Scale = (typeof SCALES)[number];

/**
 * The A15 shows about 360 x 740 CSS px (1080 x 2340 at density 480, minus its bars). The evidence
 * run takes its screenshots at 375, a common phone width.
 */
const EVIDENCE = Boolean(process.env.EVIDENCE_TASK);
const PHONE = { width: EVIDENCE ? 375 : 360, height: 740 };

/** Layout does not depend on the theme or on motion, so CI checks it once, in light; evidence runs take both themes. */
const skipUnlessLight = (testInfo: TestInfo) =>
  testInfo.project.name !== 'mobile-light' &&
  !(EVIDENCE && testInfo.project.name === 'mobile-dark');

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'desktop-light', 'the phone layout: a bottom sheet');
  await stubBasemap(page);
  await page.setViewportSize(PHONE);
});

// -- helpers ---------------------------------------------------------------------

const screen = (page: Page) => page.getByTestId('loop-options');
const sheet = (page: Page) => page.getByTestId('sheet');
const map = (page: Page) => page.getByTestId('walk-map');

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function rect(locator: Locator): Promise<Rect> {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`No box for ${String(locator)}`);
  return box;
}

const bottom = (r: Rect) => r.y + r.height;
const right = (r: Rect) => r.x + r.width;
const overlaps = (a: Rect, b: Rect) =>
  a.x < right(b) && b.x < right(a) && a.y < bottom(b) && b.y < bottom(a);

/** Opens the loops screen at `scale`% text, with the first loop drawn and the map still. */
async function openLoops(page: Page, scale: Scale) {
  await page.goto('/?state=ready');
  await page.addStyleTag({ content: `html { font-size: ${scale}% !important; }` });
  await page.getByRole('radio', { name: strings.goal.minutes(40), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${LOOPS_PATH}$`));
  await settled(page);
}

/** Cards up, the loop drawn, the map idle and the sheet at rest. */
async function settled(page: Page) {
  await expect(screen(page)).toHaveAttribute('data-loops-state', 'ready');
  await expect(page.getByTestId('loop-card').first()).toBeVisible();
  await expect(map(page)).toHaveAttribute('data-map-loaded', 'true');
  await expect(map(page)).toHaveAttribute('data-route-state', 'drawn');
  await expect(screen(page)).toHaveAttribute('data-map-idle', 'true');
  await expect(screen(page)).toHaveAttribute('data-map-moving', 'false');
  await expect(sheet(page)).toHaveAttribute('data-settled', 'true');
}

/** Where the selected loop is on the screen, from the app's own `data-route-box`. */
async function routeBox(page: Page): Promise<Rect> {
  const value = (await screen(page).getAttribute('data-route-box')) ?? '';
  const [x0, y0, x1, y1] = value.split(',').map(Number);
  if ([x0, y0, x1, y1].some((n) => n === undefined || Number.isNaN(n))) {
    throw new Error(`No route box yet: "${value}"`);
  }
  return {
    x: x0 as number,
    y: y0 as number,
    width: (x1 as number) - (x0 as number),
    height: (y1 as number) - (y0 as number),
  };
}

/** The loop sits wholly in the map above the sheet, clear of Back and the credits button. */
async function expectLoopFramed(page: Page) {
  await expect(async () => {
    const box = await routeBox(page);
    const sheetTop = (await rect(sheet(page))).y;
    expect(box.width).toBeGreaterThan(20);
    expect(box.height).toBeGreaterThan(20);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(right(box)).toBeLessThanOrEqual(page.viewportSize()?.width ?? PHONE.width);
    expect(bottom(box)).toBeLessThanOrEqual(sheetTop);
    expect(overlaps(box, await rect(page.getByRole('button', { name: strings.nav.back })))).toBe(
      false,
    );
    expect(overlaps(box, await rect(page.getByTestId('credits-button')))).toBe(false);
  }).toPass();
  const id = await screen(page).getAttribute('data-selected-loop');
  await expect(screen(page)).toHaveAttribute('data-framed-loop', id ?? '');
}

/** A pan that takes the loop out of view: a drag across the strip of map above the sheet. */
async function panAway(page: Page) {
  const sheetTop = (await rect(sheet(page))).y;
  const y = Math.max(24, Math.min(sheetTop - 24, 100));
  await page.mouse.move(300, y);
  await page.mouse.down();
  await page.mouse.move(160, y, { steps: 6 });
  await page.mouse.move(24, y, { steps: 6 });
  await page.mouse.up();
}

/** A viewport screenshot, for the evidence folder when EVIDENCE_TASK is set. */
async function shot(page: Page, testInfo: TestInfo, name: string) {
  await settled(page);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const file = `${name}--${testInfo.project.name}.png`;
  const body = await page.screenshot();
  const task = process.env.EVIDENCE_TASK;
  if (task) {
    const dir = path.resolve(import.meta.dirname, '../../../docs/evidence', task);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, file), body);
  }
  await testInfo.attach(file, { body, contentType: 'image/png' });
}

// -- C1 and C2: the card fits, the loop is framed ------------------------------------

for (const scale of SCALES) {
  test(`${scale}% text: the card is whole above the buttons, and the loop is framed above the sheet`, async ({
    page,
  }, testInfo) => {
    test.skip(skipUnlessLight(testInfo), 'layout does not depend on the theme or on motion');
    await openLoops(page, scale);

    const card = page.getByTestId('loop-card').first();
    const start = page.getByRole('button', { name: loopStrings.start });
    const shuffle = page.getByRole('button', { name: loopStrings.shuffle });
    const badges = card.locator('[data-variant]');
    expect(await badges.count()).toBeGreaterThanOrEqual(2);

    if (scale === 130) {
      // C1: the half sheet is as tall as the card needs (no scrolling), so nothing is cut or
      // hidden behind Shuffle and Start walk.
      await expect(async () => {
        const body = sheet(page).locator('.overflow-y-auto');
        const scrolls = await body.evaluate((el) => el.scrollHeight - el.clientHeight);
        expect(scrolls).toBeLessThanOrEqual(1);
        const buttonsTop = Math.min((await rect(start)).y, (await rect(shuffle)).y);
        expect(bottom(await rect(card))).toBeLessThanOrEqual(buttonsTop);
        for (let i = 0; i < (await badges.count()); i++) {
          const badge = await rect(badges.nth(i));
          expect(bottom(badge)).toBeLessThanOrEqual(buttonsTop);
          expect(badge.y).toBeGreaterThan(0);
        }
      }).toPass();
      // Distance and time sit side by side, not stacked.
      const values = card.locator('dd');
      const [distance, time] = [await rect(values.nth(0)), await rect(values.nth(1))];
      expect(Math.abs(distance.y - time.y)).toBeLessThanOrEqual(2);
      expect(time.x).toBeGreaterThan(right(distance));
      expect(right(time)).toBeLessThanOrEqual(right(await rect(card)));
    } else {
      // 200%: not everything fits in 88% of a phone, so the body scrolls; the badges are
      // reachable, and once there are above the buttons and inside the sheet's body.
      await badges.first().scrollIntoViewIfNeeded();
      await expect(async () => {
        const buttonsTop = Math.min((await rect(start)).y, (await rect(shuffle)).y);
        const bodyTop = (await rect(sheet(page).locator('.overflow-y-auto'))).y;
        for (let i = 0; i < (await badges.count()); i++) {
          await badges.nth(i).scrollIntoViewIfNeeded();
          const badge = await rect(badges.nth(i));
          expect(bottom(badge)).toBeLessThanOrEqual(buttonsTop);
          expect(badge.y).toBeGreaterThanOrEqual(bodyTop);
        }
      }).toPass();
      await sheet(page)
        .locator('.overflow-y-auto')
        .evaluate((el) => el.scrollTo(0, 0));
    }
    // Nothing runs off the side of the screen.
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(wide).toBeLessThanOrEqual(1);

    // C2: the first loop is whole in the map above the sheet.
    await expectLoopFramed(page);
    await shot(page, testInfo, `loops-${scale}-half`);

    // ...and frames again when the sheet snaps: bigger at peek, and still above the sheet.
    const half = await routeBox(page);
    const handle = page.getByTestId('sheet-handle');
    await handle.focus();
    await page.keyboard.press('ArrowDown');
    await expect(sheet(page)).toHaveAttribute('data-snap', 'peek');
    await settled(page);
    await expectLoopFramed(page);
    expect((await routeBox(page)).height).toBeGreaterThan(half.height);
    await page.keyboard.press('ArrowUp');
    await expect(sheet(page)).toHaveAttribute('data-snap', 'half');
    await settled(page);
    await expectLoopFramed(page);
    await page.keyboard.press('ArrowUp');
    await expect(sheet(page)).toHaveAttribute('data-snap', 'full');
    await settled(page);
    await expectLoopFramed(page);
    await shot(page, testInfo, `loops-${scale}-full`);
  });
}

// -- C3 and C4: the credits, and the way back to the loop ---------------------------------

for (const scale of SCALES) {
  test(`${scale}% text: the credits are an "i" clear of Back, and a pan away can be undone`, async ({
    page,
  }, testInfo) => {
    test.skip(skipUnlessLight(testInfo), 'layout does not depend on the theme or on motion');
    await openLoops(page, scale);
    const back = page.getByRole('button', { name: strings.nav.back });
    const credits = page.getByTestId('credits-button');
    const handle = page.getByTestId('sheet-handle');

    // C3, at the full snap (where the old credit box covered Back): the button is in the
    // top-right corner, the panel opens below it, and neither touches Back or leaves the screen.
    await handle.focus();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect(sheet(page)).toHaveAttribute('data-snap', 'full');
    await settled(page);
    const button = await rect(credits);
    expect(button.height).toBeGreaterThanOrEqual(48);
    expect(overlaps(button, await rect(back))).toBe(false);
    expect(right(button)).toBeLessThanOrEqual(PHONE.width);
    await expect(page.getByTestId('credits-panel')).toHaveCount(0);

    await credits.click();
    await expect(credits).toHaveAttribute('aria-expanded', 'true');
    const panel = page.getByTestId('credits-panel');
    await expect(panel).toContainText('© OpenStreetMap contributors · OpenFreeMap · OpenMapTiles');
    for (const name of ['OpenStreetMap', 'OpenFreeMap', 'OpenMapTiles']) {
      await expect(panel.getByRole('link', { name })).toHaveAttribute('href', /^https:\/\//);
    }
    await expect(async () => {
      const box = await rect(panel);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(right(box)).toBeLessThanOrEqual(PHONE.width);
      expect(overlaps(box, await rect(back))).toBe(false);
    }).toPass();
    await shot(page, testInfo, `loops-${scale}-credits-open`);
    await page.keyboard.press('Escape');
    await expect(credits).toHaveAttribute('aria-expanded', 'false');
    await expect(panel).toHaveCount(0);
    await expect(credits).toBeFocused();

    // C4: back at the half snap, with the loop framed, there is no re-centre button; after
    // panning the loop away there is one, and pressing it frames the loop again.
    await page.keyboard.press('Tab'); // out of the credits button, so the next keys go to the handle
    await handle.focus();
    await page.keyboard.press('ArrowDown');
    await expect(sheet(page)).toHaveAttribute('data-snap', 'half');
    await settled(page);
    await expectLoopFramed(page);
    const recentre = page.getByRole('button', { name: loopStrings.recentre });
    await expect(recentre).toHaveCount(0);
    const id = await screen(page).getAttribute('data-selected-loop');

    await panAway(page);
    await expect(screen(page)).toHaveAttribute('data-map-moving', 'false');
    await expect(screen(page)).toHaveAttribute('data-framed-loop', '');
    await expect(recentre).toBeVisible();
    // It sits in the top row with Back and the credits "i", above the sheet and clear of both.
    await expect(async () => {
      const box = await rect(recentre);
      expect(bottom(box)).toBeLessThanOrEqual((await rect(sheet(page))).y);
      expect(right(box)).toBeLessThanOrEqual(PHONE.width);
      expect(box.height).toBeGreaterThanOrEqual(48);
      expect(overlaps(box, await rect(credits))).toBe(false);
      expect(overlaps(box, await rect(back))).toBe(false);
    }).toPass();
    await shot(page, testInfo, `loops-${scale}-panned`);

    await recentre.click();
    await expect(recentre).toHaveCount(0);
    await settled(page);
    await expect(screen(page)).toHaveAttribute('data-framed-loop', id ?? '');
    await expectLoopFramed(page);
  });
}
