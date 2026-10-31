import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { evidence } from './evidence';
import { freezeAt, release, settled } from './motion-support';
import { realMotion } from './storage';

// About motion itself: the app's real motion, not the e2e suite's fast motion (e2e/storage.ts).
test.use({ storageState: realMotion });

// M0: the shared motion pieces (DESIGN.md §5, "Shared pieces") on /dev/motion. Press, the
// segmented glide, a chip's pop and tick, and Presence settle, checked by state (motion-support's
// `settled`), never by time; reduced motion leaves only opacity. Runs in mobile-light, and the
// "reduced motion" tests also in mobile-reduced-motion.

const reduced = (testInfo: TestInfo) => testInfo.project.name === 'mobile-reduced-motion';

/** The running transitions on `el`, by property, with their timing. */
async function transitions(el: Locator) {
  return el.evaluate((node) =>
    node.getAnimations().map((a) => {
      const t = a.effect?.getTiming();
      return {
        property: (a as CSSTransition).transitionProperty ?? 'script',
        duration: Number(t?.duration ?? 0),
        easing: String(t?.easing ?? ''),
      };
    }),
  );
}

const scaleOf = (el: Locator) => el.evaluate((n) => getComputedStyle(n).scale);
const opacityOf = (el: Locator) => el.evaluate((n) => Number(getComputedStyle(n).opacity));
/** The thumb's x offset, from its computed transform matrix. */
const thumbX = (el: Locator) =>
  el.evaluate((n) => new DOMMatrixReadOnly(getComputedStyle(n).transform).m41);

async function hold(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error('no box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/dev/motion');
  await expect(page.getByRole('heading', { name: 'Offlead motion kit' })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
});

test('press: held to 0.97 (rows 0.985), let go on spring-press', async ({ page }, testInfo) => {
  test.skip(reduced(testInfo), 'The reduced-motion test covers it.');
  const secondary = page.getByTestId('press-secondary');
  await hold(page, secondary);
  await expect(secondary).toHaveAttribute('data-pressed', 'true');
  await settled(secondary);
  expect(await scaleOf(secondary)).toBe('0.97');
  await page.mouse.up();
  // Let go: the scale springs back on spring-press, a linear() curve of 250 ms.
  const back = (await transitions(secondary)).find((t) => t.property === 'scale');
  expect(back?.duration).toBe(250);
  expect(back?.easing).toMatch(/^linear\(/);
  await settled(secondary);
  expect(['none', '1']).toContain(await scaleOf(secondary));

  // A plain <button> (a map control) presses on :active.
  const recentre = page.getByTestId('recenter-button');
  await hold(page, recentre);
  await settled(recentre);
  expect(await scaleOf(recentre)).toBe('0.97');
  await page.mouse.up();

  // A list row presses less.
  const row = page.getByTestId('motion-row').first().getByRole('button');
  await settled(page.getByTestId('motion-list'));
  await hold(page, row);
  await settled(row);
  expect(await scaleOf(row)).toBe('0.985');
  await page.mouse.up();

  // The primary button drops 4px instead of scaling.
  const primary = page.getByTestId('press-primary');
  await hold(page, primary);
  await settled(primary);
  expect(await primary.evaluate((n) => getComputedStyle(n).translate)).toBe('0px 4px');
  expect(['none', '1']).toContain(await scaleOf(primary));
  await evidence(page, testInfo, 'press-held');
  await page.mouse.up();
  await settled(primary);
});

test('segmented thumb glides on spring-glide', async ({ page }, testInfo) => {
  test.skip(reduced(testInfo), 'The reduced-motion test covers it.');
  const group = page.getByTestId('motion-segmented');
  const thumb = group.getByTestId('segment-thumb');
  const width = (await thumb.boundingBox())?.width ?? 0;
  expect(await thumbX(thumb)).toBe(0);
  await group.getByText('Steps', { exact: true }).click();
  const glide = (await transitions(thumb)).find((t) => t.property === 'transform');
  expect(glide?.duration).toBe(280);
  expect(glide?.easing).toMatch(/^linear\(/);
  // Mid-glide (60 ms in) it is on its way, not cut.
  await freezeAt(thumb, 60);
  const mid = await thumbX(thumb);
  expect(mid).toBeGreaterThan(width * 0.2);
  expect(mid).toBeLessThan(width * 0.95);
  await evidence(page, testInfo, 'segmented-mid-glide');
  await release(thumb);
  await settled(thumb);
  expect(await thumbX(thumb)).toBeCloseTo(width, 0);
});

test('a chosen chip pops, and a toggle chip’s tick pops in', async ({ page }, testInfo) => {
  test.skip(reduced(testInfo), 'The reduced-motion test covers it.');
  const chip = page.getByTestId('motion-time-45');
  await chip.click();
  await expect(chip).toHaveAttribute('data-selected', 'true');
  // The pop is a Web Animation of `scale` on spring-pop.
  const popped = (await transitions(chip)).find((t) => t.property === 'script');
  expect(popped?.duration).toBe(300);
  expect(popped?.easing).toMatch(/^linear\(/);
  await settled(chip);
  expect(['none', '1']).toContain(await scaleOf(chip));

  const option = page.getByTestId('motion-option-Hot day');
  const tick = option.getByTestId('chip-tick');
  expect((await tick.boundingBox())?.width ?? 0).toBeLessThan(1);
  await option.click();
  await expect(option).toHaveAttribute('aria-pressed', 'true');
  const mark = tick.locator('svg');
  const pop = (await transitions(mark)).find((t) => t.property === 'scale');
  expect(pop?.duration).toBe(300);
  await settled(option);
  expect(await opacityOf(mark)).toBe(1);
  expect(['none', '1']).toContain(await scaleOf(mark));
  expect((await tick.boundingBox())?.width ?? 0).toBeGreaterThan(12);
  await evidence(page, testInfo, 'chips-selected');

  // Off again: the tick shrinks out and its room closes.
  await option.click();
  await settled(option);
  expect(await opacityOf(mark)).toBe(0);
  expect((await tick.boundingBox())?.width ?? 0).toBeLessThan(1);
});

test('presence: a notice rises in, and leaves without a jump', async ({ page }, testInfo) => {
  test.skip(reduced(testInfo), 'The reduced-motion test covers it.');
  const below = page.getByTestId('below-notice');
  const before = (await below.boundingBox())?.y ?? 0;
  await page.getByTestId('notice-toggle').click();
  const notice = page.getByTestId('motion-notice');
  await expect(notice).toHaveAttribute('data-motion', 'entering');
  // Mid-entrance: the text is partly in and below where it lands; the line below is on its way.
  const inner = notice.locator('.ol-presence-inner');
  await freezeAt(notice, 100);
  const midOpacity = await opacityOf(inner);
  expect(midOpacity).toBeGreaterThan(0);
  expect(midOpacity).toBeLessThan(1);
  const rise = await inner.evaluate((n) => getComputedStyle(n).translate);
  expect(parseFloat(rise.split(' ')[1] ?? '0')).toBeGreaterThan(0);
  const midY = (await below.boundingBox())?.y ?? 0;
  expect(midY).toBeGreaterThan(before);
  await evidence(page, testInfo, 'presence-mid-enter');
  await release(notice);
  await settled(notice);
  expect(await opacityOf(inner)).toBe(1);
  const after = (await below.boundingBox())?.y ?? 0;
  expect(after).toBeGreaterThan(midY);

  // Out: it fades while its space closes, then it is gone.
  await page.getByTestId('notice-toggle').click();
  await expect(notice).toHaveAttribute('data-motion', 'exiting');
  await expect(notice).toHaveAttribute('inert', '');
  await freezeAt(notice, 100);
  const closing = (await below.boundingBox())?.y ?? 0;
  expect(closing).toBeLessThan(after);
  expect(closing).toBeGreaterThan(before);
  await release(notice);
  await expect(notice).toHaveCount(0);
  expect((await below.boundingBox())?.y).toBeCloseTo(before, 0);
});

test('presence: rows stagger in, a removed row closes, an added one grows', async ({
  page,
}, testInfo) => {
  test.skip(reduced(testInfo), 'The reduced-motion test covers it.');
  const list = page.getByTestId('motion-list');
  await page.getByTestId('list-replay').click();
  const rows = list.getByTestId('motion-row');
  await expect(rows).toHaveCount(4);
  // 40 ms apart, from the inner box's transition delay.
  const delays = await rows.evaluateAll((els) =>
    els.map((el) => getComputedStyle(el.firstElementChild!).transitionDelay),
  );
  expect(delays.map((d) => d.split(',')[0]?.trim())).toEqual(['0s', '0.04s', '0.08s', '0.12s']);
  await settled(list);

  const second = rows.nth(1);
  const name = await second.textContent();
  const slot = (await second.boundingBox())?.y ?? 0;
  const last = (await rows.nth(3).boundingBox())?.y ?? 0;
  await page.getByTestId('list-remove').click();
  await expect(list.getByText(name ?? '', { exact: true })).toHaveCount(1);
  await expect(list.locator('[data-motion="exiting"]')).toHaveCount(1);
  await settled(list);
  await expect(list.getByText(name ?? '', { exact: true })).toHaveCount(0);
  await expect(rows).toHaveCount(3);
  // The rows below closed up into its place.
  expect((await rows.nth(1).boundingBox())?.y).toBeCloseTo(slot, 0);

  await page.getByTestId('list-add').click();
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(1)).toHaveAttribute('data-grow', '');
  await settled(list);
  expect((await rows.nth(3).boundingBox())?.y).toBeCloseTo(last, 0);
});

test('presence settles on a paused fake clock', async ({ page }, testInfo) => {
  test.skip(reduced(testInfo), 'Not about reduced motion.');
  // CSS transitions follow the document timeline, which page.clock does not hold.
  await page.clock.install({ time: new Date('2026-10-30T09:00:00Z') });
  await page.goto('/dev/motion');
  await expect(page.getByRole('heading', { name: 'Offlead motion kit' })).toBeVisible();
  await page.clock.pauseAt(new Date('2026-10-30T09:01:00Z'));
  await page.getByTestId('notice-toggle').click();
  const notice = page.getByTestId('motion-notice');
  await expect(notice).toHaveAttribute('data-motion', 'entering');
  await settled(notice);
  await expect(notice).toHaveAttribute('data-motion', 'settled');
});

for (const scale of [130, 200]) {
  test(`fits at ${scale}% text, ticks on and the notice shown`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile-light', 'Not about colour or motion settings.');
    await page.addStyleTag({ content: `html { font-size: ${scale}% !important; }` });
    await page.evaluate(() => document.fonts.ready);
    for (const o of ['Well lit', 'Hot day']) await page.getByTestId(`motion-option-${o}`).click();
    await page.getByTestId('notice-toggle').click();
    await settled(page.locator('main, body').first());
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    // A chip that wraps keeps its tick and label inside it.
    const chip = page.getByTestId('motion-option-Hot day');
    const [box, tick] = await Promise.all([
      chip.boundingBox(),
      chip.getByTestId('chip-tick').boundingBox(),
    ]);
    expect(tick!.x).toBeGreaterThanOrEqual(box!.x);
    expect(tick!.x + tick!.width).toBeLessThanOrEqual(box!.x + box!.width);
    await evidence(page, testInfo, `motion-text-${scale}`);
  });
}

test('reduced motion: nothing moves, presence fades over 150 ms', async ({ page }, testInfo) => {
  test.skip(!reduced(testInfo), 'Runs in mobile-reduced-motion.');
  // Press: no scale, no transition.
  const secondary = page.getByTestId('press-secondary');
  await hold(page, secondary);
  await expect(secondary).toHaveAttribute('data-pressed', 'true');
  expect(await transitions(secondary)).toEqual([]);
  expect(['none', '1']).toContain(await scaleOf(secondary));
  await page.mouse.up();

  // The thumb jumps.
  const group = page.getByTestId('motion-segmented');
  const thumb = group.getByTestId('segment-thumb');
  await group.getByText('Steps', { exact: true }).click();
  expect(await transitions(thumb)).toEqual([]);
  expect(await thumbX(thumb)).toBeGreaterThan(0);

  // A chip: no pop; its tick fades only.
  const chip = page.getByTestId('motion-time-45');
  await chip.click();
  expect(await transitions(chip)).toEqual([]);
  const option = page.getByTestId('motion-option-Hot day');
  await option.click();
  const mark = option.getByTestId('chip-tick').locator('svg');
  expect((await transitions(mark)).map((t) => t.property)).toEqual(['opacity']);
  expect(await scaleOf(mark)).toBe('none');

  // Presence: opacity only, 150 ms, and no rise.
  await page.getByTestId('notice-toggle').click();
  const notice = page.getByTestId('motion-notice');
  const inner = notice.locator('.ol-presence-inner');
  const fades = await transitions(inner);
  expect(fades.map((t) => t.property)).toEqual(['opacity']);
  expect(fades[0]?.duration).toBe(150);
  expect(await inner.evaluate((n) => getComputedStyle(n).translate)).toBe('none');
  await settled(notice);
  await evidence(page, testInfo, 'reduced-settled');
  await page.getByTestId('notice-toggle').click();
  await expect(notice).toHaveCount(0);
});
