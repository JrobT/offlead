// T39: the loop options on the loops screen (well-lit, paved where possible, hot day, fewer likely
// meeting points) and the livestock notice.
//
// The real loops hook runs; the Worker's POST /loops is stubbed with three squares on Clapham
// Common (a public place, never a personal location). Each option press is a new load, sent as
// flags beside the grid square and the distance bucket (decision 67), and remembered on the phone.
// The stub answers like GraphHopper would: one loop crosses 400 m of farmland or pasture.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { LOOPS_PATH } from '../src/features/loops/contract';
import { LOOP_MODES_KEY } from '../src/features/loops/loopModes';
import { loopStrings } from '../src/features/loops/loopStrings';
import { strings } from '../src/strings';
import { stubBasemap } from './map-support';
import { settled } from './motion-support';

const COMMON = { latitude: 51.4588, longitude: -0.1475 };
const KY = 6_371_008.8 * (Math.PI / 180);
const KX = KY * Math.cos((COMMON.latitude * Math.PI) / 180);
const m = (x: number, y: number): [number, number] => [
  COMMON.longitude + x / KX,
  COMMON.latitude + y / KY,
];

/** South-west corners of three 360 m squares round the walker (1,440 m: the 20-minute target). */
const SQUARES = [
  [-180, -180],
  [-300, -60],
  [-60, -300],
] as const;

function candidates() {
  return SQUARES.map(([x, y], seed) => ({
    seed,
    distanceMeters: 1440,
    durationSeconds: 1200,
    coordinates: [m(x, y), m(x + 360, y), m(x + 360, y + 360), m(x, y + 360), m(x, y)],
    // The first loop crosses a field (GraphHopper's offlead_livestock detail), whatever the options.
    ...(seed === 0 ? { livestockMeters: 400 } : {}),
  }));
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
};

async function stubWorker(page: Page): Promise<Record<string, unknown>[]> {
  const bodies: Record<string, unknown>[] = [];
  await page.route(
    (url) => url.pathname === '/loops',
    (route) => {
      if (route.request().method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: CORS });
      }
      const body = route.request().postDataJSON() as Record<string, unknown>;
      bodies.push(body);
      return route.fulfill({ headers: CORS, json: { candidates: candidates(), cached: false } });
    },
  );
  return bodies;
}

const screen = (page: Page) => page.getByTestId('loop-options');
const map = (page: Page) => page.getByTestId('walk-map');
const option = (page: Page, name: string) =>
  page.getByRole('group', { name: loopStrings.modes.label }).getByRole('button', { name });
const toggle = (page: Page) => page.getByTestId('loop-modes-toggle');

async function shot(page: Page, testInfo: TestInfo, name: string) {
  if (!process.env.EVIDENCE_TASK) return;
  await expect(screen(page)).toHaveAttribute('data-map-idle', 'true');
  await expect(page.getByTestId('sheet')).toHaveAttribute('data-settled', 'true');
  const file = `${name}--${testInfo.project.name}.png`;
  const body = await page.screenshot();
  const dir = path.resolve(
    import.meta.dirname,
    '../../../docs/evidence',
    process.env.EVIDENCE_TASK,
  );
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, file), body);
  await testInfo.attach(file, { body, contentType: 'image/png' });
}

async function ready(page: Page) {
  await expect(screen(page)).toHaveAttribute('data-loops-state', /ready|partial/);
  await expect(page.getByTestId('loop-card').first()).toBeVisible();
  await expect(map(page)).toHaveAttribute('data-route-state', 'drawn');
}

test.use({ geolocation: COMMON, permissions: ['geolocation'] });

test.beforeEach(async ({ page }) => {
  await stubBasemap(page);
  await page.route('**/park-scores**', (route) => route.fulfill({ json: { scores: [] } }));
  await page.setViewportSize({ width: 375, height: 812 });
});

// Split in two (2026-10-30): as one test it took 44 to 66 s on CI's 2 vCPUs, past the 60 s timeout
// on a slow runner.
test('options are flags beside the square, in a fixed order, and the livestock notice shows', async ({
  page,
}, testInfo) => {
  const bodies = await stubWorker(page);
  const errors: string[] = [];
  page.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()));

  await page.goto('/');
  await page.getByRole('radio', { name: strings.goal.minutes(20), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${LOOPS_PATH}$`));
  await ready(page);
  // The usual loops first: no options field at all, and the options closed.
  expect(bodies.at(-1)).not.toHaveProperty('modes');
  await expect(toggle(page)).toHaveAttribute('aria-label', loopStrings.modesToggle(0));
  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true');
  for (const name of Object.values(loopStrings.modes).slice(1)) {
    await expect(option(page, name)).toHaveAttribute('aria-pressed', 'false');
  }
  // The first loop crosses farmland: advice on its card.
  await expect(page.getByTestId('loop-livestock').first()).toHaveText(loopStrings.livestock);
  await shot(page, testInfo, 'options-open-light');

  // Well-lit: a new load, with the flag and nothing else new.
  const before = bodies.length;
  await option(page, loopStrings.modes.lit).click();
  await expect(option(page, loopStrings.modes.lit)).toHaveAttribute('aria-pressed', 'true');
  await expect(screen(page)).toHaveAttribute('data-loop-modes', 'lit');
  await ready(page);
  expect(bodies.length).toBeGreaterThan(before);
  const lit = bodies.at(-1)!;
  expect(Object.keys(lit).sort()).toEqual(['cell', 'modes', 'requestId', 'targetMeters']);
  expect(lit.modes).toEqual(['lit']);
  const text = JSON.stringify(lit);
  for (const needle of ['51.45', '-0.14', 'lat', 'lng', 'install']) {
    expect(text, needle).not.toContain(needle);
  }

  // Two at once, in a fixed order whatever the pressing order.
  await option(page, loopStrings.modes.quiet).click();
  await expect(screen(page)).toHaveAttribute('data-loop-modes', 'lit.quiet');
  await ready(page);
  expect(bodies.at(-1)!.modes).toEqual(['lit', 'quiet']);
  await shot(page, testInfo, 'options-lit-quiet-light');

  // Hot day: the card says what it knows about water (no dog data in e2e: none mapped).
  await option(page, loopStrings.modes.hot).click();
  await ready(page);
  expect(bodies.at(-1)!.modes).toEqual(['lit', 'hot', 'quiet']);
  await expect(page.getByTestId('loop-water').first()).toHaveText(loopStrings.waterNone);
  // Escape closes the panel, back onto its button.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('loop-modes')).toHaveCount(0);
  await expect(toggle(page)).toBeFocused();
  expect(errors).toEqual([]);
});

test('options are remembered on the phone; the full sheet explains them, in light and dark', async ({
  page,
}, testInfo) => {
  const bodies = await stubWorker(page);
  const errors: string[] = [];
  page.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()));
  // Chosen on an earlier visit (the previous test presses them).
  await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [
    LOOP_MODES_KEY,
    JSON.stringify(['lit', 'hot', 'quiet']),
  ] as const);
  await page.goto('/');
  await page.getByRole('radio', { name: strings.goal.minutes(20), exact: true }).click();
  await ready(page);
  // Remembered: the first load already asks for them, and the button counts them.
  expect(bodies.at(-1)!.modes).toEqual(['lit', 'hot', 'quiet']);
  await expect(toggle(page)).toHaveAttribute('aria-label', loopStrings.modesToggle(3));

  // The full sheet explains each option on, and what it can't promise.
  await page.getByRole('button', { name: loopStrings.handleLabel }).press('ArrowUp');
  await page.getByRole('button', { name: loopStrings.handleLabel }).press('ArrowUp');
  await expect(page.getByTestId('loop-mode-help-lit')).toHaveText(loopStrings.modesHelp.lit);
  await expect(page.getByTestId('loop-mode-help-quiet')).toBeAttached();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await shot(page, testInfo, 'options-full-sheet-light');

  // Dark: the selected chips keep their contrast.
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(map(page)).toHaveAttribute('data-theme-resolved', 'dark');
  await page.getByRole('button', { name: loopStrings.handleLabel }).press('ArrowDown');
  await toggle(page).click();
  // The keyboard's focus ring on the handle is not what this picture is about.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await shot(page, testInfo, 'options-on-dark');
  // axe reads colour through opacity: check the panel once it has finished growing in.
  await settled(page.getByTestId('loop-modes'));
  const axe = await new AxeBuilder({ page })
    .include('[data-testid="loop-modes"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  await expect(option(page, loopStrings.modes.hot)).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

for (const scale of [130, 200] as const) {
  test(`the options wrap and stay reachable at ${scale}% text`, async ({ page }, testInfo) => {
    await stubWorker(page);
    await page.goto('/');
    await page.addStyleTag({ content: `html { font-size: ${scale}% !important; }` });
    await page.getByRole('radio', { name: strings.goal.minutes(20), exact: true }).click();
    await ready(page);
    await toggle(page).scrollIntoViewIfNeeded();
    await toggle(page).click();
    const group = page.getByRole('group', { name: loopStrings.modes.label });
    // Nothing runs off a 375 px screen.
    const box = await group.boundingBox();
    expect(box && box.x + box.width).toBeLessThanOrEqual(375);
    await option(page, loopStrings.modes.paved).click();
    await expect(screen(page)).toHaveAttribute('data-loop-modes', 'paved');
    await ready(page);
    await option(page, loopStrings.modes.paved).scrollIntoViewIfNeeded();
    await expect(option(page, loopStrings.modes.paved)).toBeInViewport();
    await shot(page, testInfo, `options-text-${scale}`);
  });
}
