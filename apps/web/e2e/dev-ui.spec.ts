import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type TestInfo } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { evidence } from './evidence';
import { realMotion } from './storage';

// The gallery checks the motion tokens' transitions too: the app's real motion, not the e2e
// suite's fast motion (e2e/storage.ts).
test.use({ storageState: realMotion });

// Hex values live here (and only here) to prove the tokens resolve to the
// DESIGN.md colours; components never contain them.
const expected = {
  light: { bg: '#FFFFFF', surface: '#F4F7F2', text: '#122117', primary: '#14532D', lip: '#0B3A1E' },
  dark: { bg: '#0C1410', surface: '#142019', text: '#EAF1EC', primary: '#86DCA8', lip: '#4FA877' },
} as const;

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function parseRgb(css: string): [number, number, number] {
  const c = css.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/);
  if (c) return [Number(c[1]) * 255, Number(c[2]) * 255, Number(c[3]) * 255];
  const m = css.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!m) throw new Error(`Not an rgb colour: ${css}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function luminance([r, g, b]: [number, number, number]) {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

const isDark = (testInfo: TestInfo) => testInfo.project.name.includes('dark');
const scheme = (testInfo: TestInfo) => (isDark(testInfo) ? 'dark' : 'light');

async function closeUp(target: Locator, testInfo: TestInfo, name: string) {
  const task = process.env.EVIDENCE_TASK;
  if (!task) return;
  const dir = path.resolve(import.meta.dirname, '../../../docs/evidence', task);
  await mkdir(dir, { recursive: true });
  const box = await target.boundingBox();
  if (!box) throw new Error('No box for close-up');
  const pad = 16;
  await target.page().screenshot({
    path: path.join(dir, `${name}--${testInfo.project.name}.png`),
    clip: {
      x: Math.max(0, box.x - pad),
      y: Math.max(0, box.y - pad),
      width: box.width + pad * 2,
      height: box.height + pad * 2 + 6,
    },
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto('/dev/ui');
  await expect(page.getByRole('heading', { name: 'Offlead UI kit' })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
});

test('gallery has no axe violations', async ({ page }, testInfo) => {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
  await evidence(page, testInfo, 'dev-ui');
});

test('background and tokens follow the colour scheme', async ({ page }, testInfo) => {
  const want = expected[scheme(testInfo)];
  const bg = parseRgb(await page.evaluate(() => getComputedStyle(document.body).backgroundColor));
  expect(bg).toEqual(rgb(want.bg));
  if (isDark(testInfo)) expect(luminance(bg)).toBeLessThan(0.1);
  else expect(luminance(bg)).toBeGreaterThan(0.9);

  const text = parseRgb(await page.evaluate(() => getComputedStyle(document.body).color));
  expect(text).toEqual(rgb(want.text));

  const primary = page.locator('button[data-variant="primary"]').first();
  const style = await primary.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, shadow: cs.boxShadow, radius: cs.borderTopLeftRadius };
  });
  expect(parseRgb(style.bg)).toEqual(rgb(want.primary));
  expect(style.radius).toBe('16px');
  // Lip: 0 4px 0 <primary-lip>
  expect(style.shadow).toMatch(/0px 4px 0px/);
  const lipColour = style.shadow.match(/(rgba?\([^)]*\))\s+0px 4px 0px/)?.[1] ?? '';
  expect(parseRgb(lipColour)).toEqual(rgb(want.lip));
});

/** The dark project is for what colour changes; the rest is the same in light. */
const lightOnly = (testInfo: TestInfo) =>
  test.skip(
    testInfo.project.name === 'mobile-dark',
    'Not about colour: the light project covers it.',
  );

test('fonts are the self-hosted Nunito and Figtree', async ({ page }, testInfo) => {
  lightOnly(testInfo);
  const loaded = await page.evaluate(async () => {
    await document.fonts.load('900 32px "Nunito Variable"');
    await document.fonts.load('600 16px "Figtree Variable"');
    return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family);
  });
  expect(loaded.some((f) => f.includes('Nunito'))).toBe(true);
  expect(loaded.some((f) => f.includes('Figtree'))).toBe(true);
});

test('primary button transition respects reduced motion', async ({ page }, testInfo) => {
  lightOnly(testInfo);
  const primary = page.locator('button[data-variant="primary"]').first();
  const t = await primary.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { property: cs.transitionProperty, duration: cs.transitionDuration };
  });
  if (testInfo.project.name === 'mobile-reduced-motion') {
    expect(t.property === 'none' || t.duration.split(',').every((d) => parseFloat(d) === 0)).toBe(
      true,
    );
  } else {
    // `ol-press` (DESIGN.md §5): let go on spring-press (250ms), colours over dur-instant.
    const props = t.property.split(',').map((p) => p.trim());
    const durations = t.duration.split(',').map((d) => parseFloat(d));
    expect(durations[props.indexOf('translate')]).toBeCloseTo(0.25, 2);
    expect(durations[props.indexOf('background-color')]).toBeCloseTo(0.1, 2);
  }
});

test('loading dots are static under reduced motion', async ({ page }, testInfo) => {
  lightOnly(testInfo);
  const loading = page.locator('button[data-variant="primary"][aria-disabled="true"]').first();
  const dots = loading.getByTestId('loading-dot').first();
  if (testInfo.project.name === 'mobile-reduced-motion') {
    await expect(dots).toBeHidden();
    await expect(loading).toContainText('…');
  } else {
    await expect(dots).toBeVisible();
  }
});

test('200% text still fits the gallery', async ({ page }, testInfo) => {
  lightOnly(testInfo);
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  await page.evaluate(() => document.fonts.ready);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  const culprits = await page.evaluate(() =>
    [...document.querySelectorAll('body *')]
      .filter((el) => el.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
      .slice(0, 8)
      .map(
        (el) =>
          `${el.tagName}.${String(el.className).slice(0, 60)} ${el.textContent?.slice(0, 20)}`,
      ),
  );
  expect(overflow, culprits.join('\n')).toBeLessThanOrEqual(1);
  await evidence(page, testInfo, 'dev-ui-200pct');
});

test('theme switcher forces light and dark', async ({ page }, testInfo) => {
  lightOnly(testInfo);
  await page.locator('label', { hasText: /^Dark$/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(
    luminance(parseRgb(await page.evaluate(() => getComputedStyle(document.body).backgroundColor))),
  ).toBeLessThan(0.1);
  await page.locator('label', { hasText: /^Light$/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(
    luminance(parseRgb(await page.evaluate(() => getComputedStyle(document.body).backgroundColor))),
  ).toBeGreaterThan(0.9);
});

test('close-ups: primary button pressed and focused', async ({ page }, testInfo) => {
  const primary = page.locator('button[data-variant="primary"]:not([data-demo])').first();
  await primary.evaluate((el) => el.scrollIntoView({ block: 'center' }));

  // Focused with the keyboard.
  await page.keyboard.press('Tab');
  await primary.focus();
  await expect(primary).toHaveAttribute('data-focus-visible', 'true');
  const outline = await primary.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { width: cs.outlineWidth, offset: cs.outlineOffset, style: cs.outlineStyle };
  });
  expect(outline).toEqual({ width: '2px', offset: '2px', style: 'solid' });
  await page.waitForTimeout(200);
  await closeUp(primary, testInfo, 'button-focused');
  await primary.blur();

  // Pressed with the pointer.
  const box = await primary.boundingBox();
  if (!box) throw new Error('no box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(primary).toHaveAttribute('data-pressed', 'true');
  await page.waitForTimeout(250);
  const translate = await primary.evaluate((el) => getComputedStyle(el).translate);
  expect(translate).toBe('0px 4px');
  const shadow = await primary.evaluate((el) => getComputedStyle(el).boxShadow);
  expect(shadow).not.toMatch(/0px 4px 0px/);
  await closeUp(primary, testInfo, 'button-pressed');
  await page.mouse.up();
});

test('the focus ring gap shows the card colour, nothing else', async ({ page }, testInfo) => {
  const primary = page.locator('button[data-variant="primary"]:not([data-demo])').first();
  await primary.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.keyboard.press('Tab');
  await primary.focus();
  await page.waitForTimeout(250);
  const box = await primary.boundingBox();
  if (!box) throw new Error('no box');
  const dpr = await page.evaluate(() => window.devicePixelRatio);
  const shot = (await page.screenshot()).toString('base64');
  // Sample the pixel in the middle of the 2px gap, left of the button.
  const gap = await page.evaluate(
    async ({ shot, x, y }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${shot}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext('2d');
      if (!g) throw new Error('no canvas');
      g.drawImage(img, 0, 0);
      return Array.from(g.getImageData(Math.round(x), Math.round(y), 1, 1).data.slice(0, 3));
    },
    { shot, x: (box.x - 1) * dpr, y: (box.y + box.height / 2) * dpr },
  );
  expect(gap).toEqual(rgb(expected[scheme(testInfo)].surface));
});

test('hover states are visibly different from the defaults', async ({ page }) => {
  const bgOf = (loc: ReturnType<typeof page.locator>) =>
    loc.evaluate((el) => getComputedStyle(el).backgroundColor);
  const chipCell = page.locator('button:not([data-selected]):not([data-demo]):not([disabled])', {
    hasText: /^30 min$/,
  });
  const chipDefault = await bgOf(chipCell.first());
  const chipHover = await bgOf(page.locator('button[data-demo="hover"]', { hasText: '30 min' }));
  expect(chipHover).not.toBe(chipDefault);

  const sec = page.locator('button[data-variant="secondary"]');
  const secDefault = await bgOf(sec.first());
  const secHover = await bgOf(page.locator('button[data-variant="secondary"][data-demo="hover"]'));
  expect(secHover).not.toBe(secDefault);

  const quietHover = await page
    .locator('button[data-variant="quiet"][data-demo="hover"]')
    .evaluate((el) => getComputedStyle(el).textDecorationLine);
  expect(quietHover).toBe('underline');

  if (isDark(test.info())) {
    // Dark hovers lighten.
    expect(luminance(parseRgb(chipHover))).toBeGreaterThan(luminance(parseRgb(chipDefault)));
    expect(luminance(parseRgb(secHover))).toBeGreaterThan(luminance(parseRgb(secDefault)));
  }
});

test('disabled and selected chip label is readable and matches disabled', async ({ page }) => {
  const chip = page.locator('button[disabled][data-selected]');
  await expect(chip).toBeVisible();
  const [color, bg] = await chip.evaluate((el) => {
    const cs = getComputedStyle(el);
    return [cs.color, cs.backgroundColor];
  });
  const disabledPlain = await page
    .locator('button[disabled]:not([data-selected])', { hasText: '30 min' })
    .first()
    .evaluate((el) => getComputedStyle(el).color);
  expect(color).toBe(disabledPlain);
  expect(color).not.toBe(bg);
});

test('segmented thumb uses segment-thumb fill and a 1.5px border-strong border', async ({
  page,
}, testInfo) => {
  const thumb = page.getByTestId('segment-thumb').nth(1);
  const style = await thumb.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      bg: cs.backgroundColor,
      border: cs.borderTopWidth,
      borderColor: cs.borderTopColor,
      transition: cs.transitionDuration,
      property: cs.transitionProperty,
    };
  });
  expect(parseRgb(style.bg)).toEqual(rgb(isDark(testInfo) ? '#1F2D25' : '#FFFFFF'));
  // Authored as 1.5px; Chrome snaps the computed width to whole device pixels.
  expect(parseFloat(style.border)).toBeGreaterThanOrEqual(1);
  expect(parseFloat(style.border)).toBeLessThanOrEqual(1.5);
  expect(parseRgb(style.borderColor)).toEqual(rgb(isDark(testInfo) ? '#5F7A69' : '#768A7D'));
  if (testInfo.project.name === 'mobile-reduced-motion') {
    expect(style.property === 'none' || parseFloat(style.transition) === 0).toBe(true);
  } else {
    // `ol-glide`: spring-glide, 280ms (DESIGN.md §5).
    expect(parseFloat(style.transition)).toBeCloseTo(0.28, 2);
  }
});
