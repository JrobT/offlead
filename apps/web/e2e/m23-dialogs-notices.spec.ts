// M23 (motion pass, M2 and M3): dialogs and panels, notices and lines (DESIGN.md §5).
//
//  1. loops screen: the loop options and the credits panels grow from their buttons; the send-loop
//     dialog's scrim fades and its panel scales up; each leaves on Escape after its exit, and what
//     is leaving takes no input; the card's lines fade in and do not move the sheet;
//  2. reduced motion: the same panels and dialog only fade;
//  3. walking: a notice that leaves closes its space, so the one below slides up, not jumps.
//
// Frames mid-animation come from `holdFrames` (the page pauses each animation as it starts), and
// "settled" from motion-support: nothing waits on time (lessons CI-E2E, T12). London places only.
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { LOOPS_PATH } from '../src/features/loops/contract';
import { loopStrings } from '../src/features/loops/loopStrings';
import { LONDON_START, makeLoops } from '../src/features/loops/fixtures';
import { WALKING_PATH } from '../src/features/walking/paths';
import { walkingStrings } from '../src/features/walking/walkingStrings';
import { strings } from '../src/strings';
import { evidence } from './evidence';
import { installFakeGeolocation, type Fix } from './geo-support';
import { held, holdFrames, releaseFrames } from './hold-support';
import { stubBasemap } from './map-support';
import { settled } from './motion-support';
import { realMotion } from './storage';

// About motion itself: the app's real motion, not the e2e suite's fast motion (e2e/storage.ts).
test.use({ storageState: realMotion });

const COMMON = { latitude: 51.4588, longitude: -0.1475 };
const KY = 6_371_008.8 * (Math.PI / 180);
const KX = KY * Math.cos((COMMON.latitude * Math.PI) / 180);
const m = (x: number, y: number): [number, number] => [
  COMMON.longitude + x / KX,
  COMMON.latitude + y / KY,
];
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
};

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-light', 'one project: dark and reduced are emulated');
  await stubBasemap(page);
});

const scaleOf = (el: Locator) => el.evaluate((n) => parseFloat(getComputedStyle(n).scale) || 1);
const opacityOf = (el: Locator) => el.evaluate((n) => Number(getComputedStyle(n).opacity));
const alphaOf = (el: Locator) =>
  el.evaluate((n) => {
    // `color(srgb r g b / a)`, `rgb(r g b / a)` or `oklab(... / a)`; no slash means opaque.
    const css = getComputedStyle(n).backgroundColor;
    const slash = /\/\s*([\d.]+)\s*\)/.exec(css);
    return slash ? Number(slash[1]) : css === 'rgba(0, 0, 0, 0)' ? 0 : 1;
  });

/** Frames of one thing, light and dark: names `<name>--<project>` get the scheme appended. */
async function frames(page: Page, testInfo: TestInfo, name: string) {
  if (!process.env.EVIDENCE_TASK) return;
  await evidence(page, testInfo, `${name}-light`);
  await page.emulateMedia({ colorScheme: 'dark' });
  await evidence(page, testInfo, `${name}-dark`);
  await page.emulateMedia({ colorScheme: 'light' });
}

// -- the loops screen --------------------------------------------------------------------

async function openLoops(page: Page) {
  await page.route(
    (url) => url.pathname === '/loops',
    (route) => {
      if (route.request().method() === 'OPTIONS')
        return route.fulfill({ status: 204, headers: CORS });
      const candidates = [
        [-180, -180],
        [-300, -60],
        [-60, -300],
      ].map(([x, y], seed) => ({
        seed,
        distanceMeters: 1440,
        durationSeconds: 1200,
        coordinates: [
          m(x!, y!),
          m(x! + 360, y!),
          m(x! + 360, y! + 360),
          m(x!, y! + 360),
          m(x!, y!),
        ],
        // The first loop crosses a field (GraphHopper's livestock detail): a line on its card.
        ...(seed === 0 ? { livestockMeters: 400 } : {}),
      }));
      return route.fulfill({ headers: CORS, json: { candidates, cached: false } });
    },
  );
  await page.route('**/park-scores**', (route) => route.fulfill({ json: { scores: [] } }));
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await page.getByRole('radio', { name: strings.goal.minutes(20), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${LOOPS_PATH}$`));
  await expect(page.getByTestId('loop-options')).toHaveAttribute(
    'data-loops-state',
    /ready|partial/,
  );
  await expect(page.getByTestId('walk-map')).toHaveAttribute('data-route-state', 'drawn');
  await expect(page.getByTestId('sheet')).toHaveAttribute('data-settled', 'true');
}

test.describe('loops screen', () => {
  test.use({ geolocation: COMMON, permissions: ['geolocation'] });

  test('panels grow from their buttons and the send dialog scales up; each leaves on Escape', async ({
    page,
  }, testInfo) => {
    await openLoops(page);

    // -- the loop options panel: from its button, 0.9 and faded, on spring-enter ----------------
    const toggle = page.getByTestId('loop-modes-toggle');
    const options = page.getByTestId('loop-modes');
    await holdFrames(page, '[data-testid=loop-modes]', 70);
    await toggle.click();
    await held(page);
    await expect(options).toHaveAttribute('data-state', 'open');
    expect(await scaleOf(options)).toBeGreaterThanOrEqual(0.9);
    expect(await scaleOf(options)).toBeLessThan(1);
    expect(await opacityOf(options)).toBeLessThan(1);
    // The origin is the middle of the button: 56 px (button and gap) + 24 px right of the panel's
    // left edge, 8 px gap + 24 px above its top edge.
    const origin = await options.evaluate((n) => getComputedStyle(n).transformOrigin);
    const [ox, oy] = origin.split(' ').map(parseFloat);
    expect(ox).toBeCloseTo(80, 0);
    expect(oy).toBeCloseTo(-32, 0);
    await frames(page, testInfo, 'options-mid-grow');
    await releaseFrames(page);
    await settled(options);
    expect(await scaleOf(options)).toBe(1);
    expect(await opacityOf(options)).toBe(1);
    await frames(page, testInfo, 'options-rest');

    // Escape: it takes no input at once (inert), plays its exit, then goes; focus is on the button.
    await holdFrames(page, '[data-testid=loop-modes]', 90);
    await page.keyboard.press('Escape');
    await held(page);
    await expect(options).toHaveAttribute('data-state', 'closed');
    await expect(options).toHaveAttribute('inert', '');
    await expect(options).toHaveAttribute('data-motion', 'exiting');
    expect(await scaleOf(options)).toBeGreaterThanOrEqual(0.95);
    expect(await scaleOf(options)).toBeLessThan(1);
    await expect(toggle).toBeFocused();
    await frames(page, testInfo, 'options-mid-exit');
    await releaseFrames(page);
    await expect(options).toHaveCount(0);

    // -- the credits panel, below its button (top right), growing from the middle of it ----------
    const credits = page.getByTestId('credits-panel');
    await holdFrames(page, '[data-testid=credits-panel]', 70);
    await page.getByTestId('credits-button').click();
    await held(page);
    await expect(credits).toHaveAttribute('data-state', 'open');
    expect(await scaleOf(credits)).toBeLessThan(1);
    const [cx, cy] = (await credits.evaluate((n) => getComputedStyle(n).transformOrigin))
      .split(' ')
      .map(parseFloat);
    expect(cy).toBeCloseTo(-24, 0); // 24 px above the panel's top edge: the button's middle
    expect(cx).toBeGreaterThan(0);
    await frames(page, testInfo, 'credits-mid-grow');
    await releaseFrames(page);
    await settled(credits);
    // Pressing the button again closes it, with its exit.
    await page.getByTestId('credits-button').click();
    await expect(credits).toHaveCount(0);

    // -- the card's lines: they fade in and rise, and the sheet does not move ---------------------
    // A new load (an option on) puts new cards on the sheet; their lines enter with them.
    const sheet = page.getByTestId('sheet');
    await holdFrames(page, '[data-testid=loop-card] .ol-presence', 80);
    await toggle.click();
    await page
      .getByRole('group', { name: loopStrings.modes.label })
      .getByRole('button', { name: loopStrings.modes.lit })
      .click();
    await held(page);
    const line = page.getByTestId('loop-livestock').first();
    await expect(line).toBeVisible();
    await expect(sheet).toHaveAttribute('data-settled', 'true');
    const inner = page.getByTestId('loop-card').first().locator('.ol-presence').first();
    await expect(inner).toHaveAttribute('data-motion', 'entering');
    expect(await opacityOf(inner.locator('.ol-presence-inner'))).toBeLessThan(1);
    const heightMid = (await sheet.boundingBox())!.height;
    await frames(page, testInfo, 'card-line-mid-enter');
    await releaseFrames(page);
    await settled(page.getByTestId('loop-card').first());
    // Their space was there from the first frame: the sheet is as tall as it will be.
    expect((await sheet.boundingBox())!.height).toBe(heightMid);
    await page.keyboard.press('Escape');

    // -- the send dialog: the scrim fades in (colour, not opacity), the panel scales up ----------
    const send = page.getByTestId('send-loop');
    const scrim = page.locator('.ol-scrim');
    const panel = page.getByTestId('send-loop-panel');
    await holdFrames(page, '.ol-scrim', 80);
    await send.click();
    await held(page);
    await expect(scrim).toHaveAttribute('data-entering', 'true');
    const mid = await alphaOf(scrim);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(0.4);
    // Opacity stays 1 on the scrim: the panel inside it must not fade with it.
    expect(await opacityOf(scrim)).toBe(1);
    expect(await scaleOf(page.locator('.ol-dialog'))).toBeGreaterThanOrEqual(0.96);
    expect(await scaleOf(page.locator('.ol-dialog'))).toBeLessThan(1);
    await frames(page, testInfo, 'dialog-mid-enter');
    await releaseFrames(page);
    await settled(scrim);
    expect(await alphaOf(scrim)).toBeCloseTo(0.4, 1);
    expect(await scaleOf(page.locator('.ol-dialog'))).toBe(1);
    // react-aria's focus is in the dialog once it has entered.
    await expect.poll(() => panel.evaluate((n) => n.contains(document.activeElement))).toBe(true);
    await frames(page, testInfo, 'dialog-rest');

    // Escape: it leaves on ease-away, takes no pointer events while it does, and focus goes back.
    await holdFrames(page, '.ol-scrim', 100);
    await page.keyboard.press('Escape');
    await held(page);
    await expect(scrim).toHaveAttribute('data-exiting', 'true');
    expect(await scrim.evaluate((n) => getComputedStyle(n).pointerEvents)).toBe('none');
    expect(await opacityOf(page.locator('.ol-dialog'))).toBeLessThan(1);
    expect(await scaleOf(page.locator('.ol-dialog'))).toBeLessThan(1);
    await frames(page, testInfo, 'dialog-mid-exit');
    await releaseFrames(page);
    await expect(panel).toHaveCount(0);
    await expect(send).toBeFocused();

    // -- reduced motion: the same panel and dialog only fade ---------------------------------------
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await holdFrames(page, '[data-testid=loop-modes]', 60);
    await toggle.click();
    await held(page);
    await expect(options).toHaveAttribute('data-state', 'open');
    expect(await scaleOf(options)).toBe(1);
    expect(await opacityOf(options)).toBeLessThan(1);
    await releaseFrames(page);
    await settled(options);
    await page.keyboard.press('Escape');
    await expect(options).toHaveCount(0);
    await holdFrames(page, '.ol-scrim', 60);
    await send.click();
    await held(page);
    await expect(scrim).toHaveAttribute('data-entering', 'true');
    expect(await scaleOf(page.locator('.ol-dialog'))).toBe(1);
    expect(await opacityOf(page.locator('.ol-dialog'))).toBeLessThan(1);
    await releaseFrames(page);
    await settled(scrim);
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
  });
});

// -- the walking screen ---------------------------------------------------------------------

const T0 = Date.UTC(2026, 9, 30, 9, 0, 0);
const HERE: Fix = { lat: LONDON_START.lat, lng: LONDON_START.lng, t: T0, accuracy: 5 };
const loop = makeLoops({
  goal: { kind: 'time', minutes: 10 },
  start: LONDON_START,
  startSource: 'gps',
})[0]!;

test('a notice that leaves closes its space: the one below slides up, it does not jump', async ({
  page,
}, testInfo) => {
  await installFakeGeolocation(page);
  await page.clock.install({ time: T0 });
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto('/');
  await page.evaluate(
    ({ loop: l, first, path }) => {
      window.__geo.set(first);
      const state = { usr: { loopId: l.id, loop: l }, key: 'e2e-m23', idx: 1 };
      history.pushState(state, '', path);
      window.dispatchEvent(new PopStateEvent('popstate', { state }));
    },
    { loop, first: HERE, path: WALKING_PATH },
  );
  const walking = page.getByTestId('walking-screen');
  await expect(walking).toHaveAttribute('data-status', 'recording');
  await page.evaluate((f) => window.__geo.emit({ ...f, t: Date.now() }), HERE);
  const screenOn = page.getByTestId('screen-on-notice');
  const weak = page.getByTestId('gps-weak');
  await expect(screenOn).toBeVisible();
  await settled(page.getByTestId('walk-notices'));
  const topAlone = (await screenOn.boundingBox())!.y;

  // No fix for 15 s: "GPS is weak" arrives above it and pushes it down.
  await page.clock.runFor(16_000);
  await expect(weak).toBeVisible();
  await settled(page.getByTestId('walk-notices'));
  const topBelow = (await screenOn.boundingBox())!.y;
  expect(topBelow).toBeGreaterThan(topAlone + 20);
  await frames(page, testInfo, 'walking-notices-rest');

  // A good fix: it goes, its space closes, and the notice below rises into the gap, no jump.
  await holdFrames(page, '[data-testid=walk-notices] .ol-presence', 100);
  await page.evaluate((f) => window.__geo.emit({ ...f, t: Date.now(), accuracy: 5 }), HERE);
  await held(page);
  await expect(weak.locator('xpath=ancestor::*[@data-motion][1]')).toHaveAttribute(
    'data-motion',
    'exiting',
  );
  expect(
    await opacityOf(weak.locator('xpath=ancestor::*[contains(@class,"ol-presence-inner")][1]')),
  ).toBeLessThan(1);
  const topMid = (await screenOn.boundingBox())!.y;
  expect(topMid).toBeLessThan(topBelow);
  expect(topMid).toBeGreaterThan(topAlone);
  await expect(weak.locator('xpath=ancestor::*[@data-motion][1]')).toHaveAttribute('inert', '');
  await frames(page, testInfo, 'walking-notices-mid-exit');
  await releaseFrames(page);
  await expect(weak).toHaveCount(0);
  await settled(page.getByTestId('walk-notices'));
  expect((await screenOn.boundingBox())!.y).toBeCloseTo(topAlone, 0);

  // Dismissing the screen-on notice: it fades and its space closes (nothing below to move).
  await page.getByRole('button', { name: walkingStrings.dismiss }).click();
  await expect(screenOn).toHaveCount(0);
  await expect(page.getByTestId('walk-notices').locator('.ol-presence')).toHaveCount(0);
});
