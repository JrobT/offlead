// M5 and M6 (DESIGN.md §5, "Loops screen", "Home and intro"): the loops arriving, Shuffle's swap,
// the carousel's dots, the badges, a dropped place landing, and the home map's pins popping in
// after its loop has drawn. London only (Clapham Common), on the fake loops hook and the fixture
// tiles, like j1-find-loop.
//
// Waits are on state, never time (e2e/motion-support.ts): mid-animation frames are held with
// `freezeAt`, or, for the swap (which starts when the new loops land, between two Playwright
// calls), by a MutationObserver that holds it the moment its still copy is put in. Two tests,
// one map load each, so the CI job stays short. Evidence (EVIDENCE_TASK=M56) adds dark, 130% and
// 200% text frames of the same states.
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { LOOPS_PATH } from '../src/features/loops/contract';
import { loopStrings } from '../src/features/loops/loopStrings';
import { placeStrings } from '../src/features/places/placeStrings';
import { strings } from '../src/strings';
import { stubBasemap } from './map-support';
import { freezeAt, release, settled } from './motion-support';
import { realMotion } from './storage';

// About motion itself: the app's real motion, not the e2e suite's fast motion (e2e/storage.ts).
test.use({ storageState: realMotion });

const LONDON = { latitude: 51.4618, longitude: -0.1384 };
test.use({ geolocation: LONDON, permissions: ['geolocation'] });

const PHONE = { width: 375, height: 812 };
const screen = (page: Page) => page.getByTestId('loop-options');
const map = (page: Page) => page.getByTestId('walk-map');
const swap = (page: Page) => page.getByTestId('loop-swap');

test.beforeEach(async ({ page }) => {
  await stubBasemap(page);
  await page.setViewportSize(PHONE);
});

/** A viewport screenshot kept as evidence (EVIDENCE_TASK only). */
async function shot(page: Page, testInfo: TestInfo, name: string) {
  const task = process.env.EVIDENCE_TASK;
  if (!task) return;
  const body = await page.screenshot();
  const dir = path.resolve(import.meta.dirname, '../../../docs/evidence', task);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${name}.png`), body);
  await testInfo.attach(name, { body, contentType: 'image/png' });
}

/** Computed `animation-name` and `animation-delay` of each element, as "name@delay" lists. */
function animationsOf(locator: Locator) {
  return locator.evaluateAll((els) =>
    els.map((el) => {
      const style = getComputedStyle(el);
      const names = style.animationName.split(', ');
      const delays = style.animationDelay.split(', ');
      return names.map((n, i) => `${n}@${delays[i] ?? delays[0]}`).join(' ');
    }),
  );
}

/** Holds the next swap at `ms` the moment its still copy goes in (before any frame of it). */
async function holdNextSwapAt(page: Page, ms: number) {
  await swap(page).evaluate((el, at) => {
    const ghosts = el.querySelector('.ol-swap-ghost')!;
    const observer = new MutationObserver(() => {
      if (!ghosts.firstElementChild) return;
      observer.disconnect();
      for (const a of el.getAnimations({ subtree: true })) {
        if (a.effect?.getTiming().iterations === Infinity) continue;
        a.pause();
        a.currentTime = at;
      }
    });
    observer.observe(ghosts, { childList: true });
  }, ms);
}

/** Opacity and blur (px) of an element now. */
function look(locator: Locator) {
  return locator.evaluate((el) => {
    const style = getComputedStyle(el);
    const blur = /blur\(([\d.]+)px\)/.exec(style.filter);
    return { opacity: Number(style.opacity), blur: blur ? Number(blur[1]) : 0 };
  });
}

async function openLoops(page: Page) {
  await page.goto('/?state=ready');
  await page.getByRole('radio', { name: strings.goal.minutes(40), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${LOOPS_PATH}$`));
  await expect(screen(page)).toHaveAttribute('data-loops-state', 'ready');
  await expect(map(page)).toHaveAttribute('data-route-state', 'drawn');
  await expect(screen(page)).toHaveAttribute('data-map-idle', 'true');
  await expect(page.getByTestId('sheet')).toHaveAttribute('data-settled', 'true');
  await settled(swap(page));
}

test('loops land staggered, Shuffle swaps them through a blur, the dot morphs and a dropped place lands', async ({
  page,
}, testInfo) => {
  // The page's clock, running in real time until the dropped place (see that step).
  await page.clock.install();
  await openLoops(page);
  const cards = page.getByTestId('loop-card');
  await expect(cards).toHaveCount(3);

  await test.step('cards arrive 40 ms apart, their badges pop in after them', async () => {
    const slides = page.getByTestId('loop-carousel').locator('.ol-card-in');
    expect(await animationsOf(slides)).toEqual([
      'ol-card-fade@0s ol-card-rise@0s',
      'ol-card-fade@0.04s ol-card-rise@0.04s',
      'ol-card-fade@0.08s ol-card-rise@0.08s',
    ]);
    const badges = await animationsOf(cards.first().locator('.ol-badge-in'));
    expect(badges.slice(0, 2)).toEqual([
      'ol-card-fade@0.12s ol-badge-pop@0.12s',
      'ol-card-fade@0.16s ol-badge-pop@0.16s',
    ]);
  });

  await test.step('Shuffle: the old cards fade into a blur over the new ones fading out of it', async () => {
    const before = await cards.first().getAttribute('data-loop-id');
    const sheetBox = await page.getByTestId('sheet').boundingBox();
    await holdNextSwapAt(page, 100);
    await page.getByRole('button', { name: loopStrings.shuffle }).click();
    await expect(swap(page)).toHaveAttribute('data-motion', 'entering');
    const ghost = swap(page).locator('.ol-swap-ghost > *');
    await expect(ghost).toHaveCount(1);
    // Mid-way: the old copy half gone into the blur, the new content half in out of it.
    const old = await look(ghost);
    expect(old.opacity).toBeGreaterThan(0.05);
    expect(old.opacity).toBeLessThan(0.95);
    expect(old.blur).toBeGreaterThan(0.5);
    const incoming = await look(swap(page).locator('> div').first());
    expect(incoming.opacity).toBeLessThan(0.95);
    expect(incoming.blur).toBeGreaterThan(0.5);
    // The copy is a picture only: three cards answer, all new; it takes no room of its own.
    await expect(cards).toHaveCount(3);
    expect(await cards.first().getAttribute('data-loop-id')).not.toBe(before);
    expect(await swap(page).locator('.ol-swap-ghost').getAttribute('aria-hidden')).toBe('true');
    await shot(page, testInfo, 'shuffle-mid-swap-100ms--mobile-light');
    await release(swap(page));
    await settled(swap(page));
    await expect(ghost).toHaveCount(0);
    // The sheet kept its snap; the map flies to the new first loop and frames it.
    await expect(page.getByTestId('sheet')).toHaveAttribute('data-snap', 'half');
    expect(Math.abs((await page.getByTestId('sheet').boundingBox())!.y - sheetBox!.y)).toBeLessThan(
      80,
    );
    await expect(screen(page)).toHaveAttribute(
      'data-framed-loop',
      (await cards.first().getAttribute('data-loop-id')) ?? '',
    );
  });

  await test.step('the current dot morphs from 8 to 24 px on spring-glide', async () => {
    const pills = page.getByTestId('loop-dot').locator('span');
    const glide = await pills.first().evaluate((el) => {
      const s = getComputedStyle(el);
      return { property: s.transitionProperty, duration: s.transitionDuration };
    });
    expect(glide.property).toBe('width, background-color');
    expect(glide.duration).toBe('0.28s, 0.1s');
    // Pressed and held at 60 ms: the old dot narrowing, the new one widening.
    await page.evaluate(async () => {
      const dots = document.querySelectorAll<HTMLElement>('[data-testid=loop-dot]');
      const next = dots[1]!.firstElementChild as HTMLElement;
      // Before the click, read the widths, so the change is a transition from them.
      for (const dot of dots) void getComputedStyle(dot.firstElementChild!).width;
      dots[1]!.click();
      // React commits the click on a microtask: wait for it (no frame passes), then hold.
      for (let i = 0; i < 1000 && !next.className.includes('w-space-4'); i++) {
        await Promise.resolve();
      }
      for (const dot of dots) {
        const pill = dot.firstElementChild as HTMLElement;
        void getComputedStyle(pill).width;
        for (const a of pill.getAnimations()) {
          a.pause();
          a.currentTime = 60;
        }
      }
    });
    const widths = await pills.evaluateAll((els) =>
      els.map((e) => e.getBoundingClientRect().width),
    );
    expect(widths[0]).toBeGreaterThan(8.5);
    expect(widths[0]).toBeLessThan(23.5);
    expect(widths[1]).toBeGreaterThan(8.5);
    expect(widths[1]).toBeLessThan(23.5);
    await shot(page, testInfo, 'dots-mid-morph-60ms--mobile-light');
    await release(page.getByRole('group', { name: loopStrings.dotsLabel }));
    await settled(page.getByRole('group', { name: loopStrings.dotsLabel }));
    expect(
      await pills.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width))),
    ).toEqual([8, 24, 8]);
    await expect(screen(page)).toHaveAttribute('data-selected-index', '1');
  });

  await test.step('a dropped place falls 12 px, overshoots a little and lands', async () => {
    await expect(screen(page)).toHaveAttribute('data-map-idle', 'true');
    // Every value the drop writes, in order, as it plays on the map's own frames.
    await page.evaluate(() => {
      const seen: string[] = [];
      (window as unknown as { __drop: string[] }).__drop = seen;
      new MutationObserver((records) => {
        for (const r of records) {
          const el = r.target as HTMLElement;
          if (r.attributeName === 'data-place-drop-y') seen.push(el.dataset.placeDropY ?? '');
          else seen.push(el.dataset.placeDrop ?? '');
        }
      }).observe(document.body, {
        subtree: true,
        attributeFilter: ['data-place-drop', 'data-place-drop-y'],
      });
    });
    const box = (await map(page).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + 200, { button: 'right' });
    const dialog = page.getByTestId('place-dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: placeStrings.presets[0] }).click();
    // The drop plays on the map's frames. Its overshoot is about 80 ms of its 300, which one slow
    // frame on a 2-vCPU runner steps right over (it failed so on CI, and locally under load): hold
    // the page's clock and play it 16 ms at a time, so every frame of the curve is drawn.
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
    await dialog.getByRole('button', { name: placeStrings.dialog.save }).click();
    const landed = page.locator('[data-place-drop="landed"]');
    for (let i = 0; i < 500 && (await landed.count()) === 0; i++) await page.clock.runFor(16);
    await page.clock.resume();
    await expect(dialog).toBeHidden();
    await expect(landed).toHaveCount(1);
    const drop = await page.evaluate(() => (window as unknown as { __drop: string[] }).__drop);
    const ys = drop.filter((v) => /^-?[\d.]+$/.test(v)).map(Number);
    expect(drop[0]).toBe('dropping');
    expect(ys[0]).toBe(-12);
    // Past its spot (spring-pop's overshoot) before it settles exactly on it.
    expect(Math.max(...ys)).toBeGreaterThan(0.2);
    expect(ys.at(-1)).toBe(0);
    expect(drop.at(-1)).toBe('landed');
    await expect(map(page)).toHaveAttribute('data-places-rendered', '1');
  });

  await test.step('reduced motion: a shuffle only crossfades, the cards only fade', async () => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await holdNextSwapAt(page, 75);
    await page.getByRole('button', { name: loopStrings.shuffle }).click();
    const ghost = swap(page).locator('.ol-swap-ghost > *');
    await expect(ghost).toHaveCount(1);
    const old = await look(ghost);
    expect(old.opacity).toBeCloseTo(0.5, 1);
    expect(old.blur).toBe(0);
    // The new cards (the copy's are stills, `animation: none`).
    expect(await animationsOf(page.getByTestId('loop-carousel').locator('.ol-card-in'))).toEqual([
      'ol-card-fade@0s',
      'ol-card-fade@0s',
      'ol-card-fade@0s',
    ]);
    expect(await animationsOf(cards.first().locator('.ol-badge-in'))).toContain('none@0s');
    await release(swap(page));
    await settled(swap(page));
    await expect(ghost).toHaveCount(0);
  });
});

test('the home map draws its loop, then pops its pins in; reduced motion shows them at once', async ({
  page,
}, testInfo) => {
  await page.goto('/');
  const home = page.getByTestId('home-map');
  const pins = home.getByTestId('home-map-pin');
  await expect(pins).toHaveCount(2);
  expect(await animationsOf(pins)).toEqual([
    'ol-home-pin-fade@1.6s ol-home-pin-pop@1.6s',
    'ol-home-pin-fade@1.64s ol-home-pin-pop@1.64s',
  ]);
  // Each pin scales about its own middle.
  expect(await pins.first().evaluate((el) => getComputedStyle(el).transformBox)).toBe('fill-box');

  // Mid-way: the loop half drawn, no pins yet; then the loop drawn and the first pin mid-pop.
  await freezeAt(home, 800);
  expect(await pins.evaluateAll((els) => els.map((e) => getComputedStyle(e).opacity))).toEqual([
    '0',
    '0',
  ]);
  await shot(page, testInfo, 'home-loop-drawing-800ms--mobile-light');
  await freezeAt(home, 1660);
  const scale = await pins.first().evaluate((el) => Number(getComputedStyle(el).scale));
  expect(scale).toBeGreaterThan(0.5);
  expect(scale).toBeLessThan(1);
  await shot(page, testInfo, 'home-pins-popping-1660ms--mobile-light');
  await release(home);
  await settled(home);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await expect(pins).toHaveCount(2);
  expect(await animationsOf(pins)).toEqual(['none@0s', 'none@0s']);
  expect(
    await home
      .locator('.ol-home-route')
      .evaluateAll((els) => els.map((e) => getComputedStyle(e).animationName)),
  ).toEqual(['none', 'none']);
  await shot(page, testInfo, 'home-reduced--mobile-reduced-motion');
});
