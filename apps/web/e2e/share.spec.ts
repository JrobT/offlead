import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const photoPath = path.resolve(
  import.meta.dirname,
  '../src/features/share/fixtures/sample-photo.jpg',
);

const composer = (page: Page) => page.getByRole('region', { name: 'Share your walk', exact: true });
const refusedComposer = (page: Page) =>
  page.getByRole('region', { name: 'Share your walk, photos refused' });
const preview = (page: Page) => composer(page).getByRole('slider', { name: 'Card preview' });

/**
 * Evidence screenshots, as JPEG (q80) to keep the repo small. The reduced-motion
 * project looks the same as mobile-light, so it adds no files.
 */
async function shot(target: Locator | Page, testInfo: TestInfo, name: string) {
  const task = process.env.EVIDENCE_TASK;
  if (!task || testInfo.project.name === 'mobile-reduced-motion') return;
  const dir = path.resolve(import.meta.dirname, '../../../docs/evidence', task);
  await mkdir(dir, { recursive: true });
  const page = 'page' in target ? target.page() : target;
  await page.waitForTimeout(300); // let chip and toggle transitions finish
  await target.screenshot({
    path: path.join(dir, `${name}--${testInfo.project.name}.jpg`),
    type: 'jpeg',
    quality: 80,
    ...('goto' in target ? { fullPage: true } : {}),
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto('/dev/share');
  await expect(page.getByRole('heading', { name: 'Share cards', level: 1 })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(preview(page)).toHaveAttribute('data-drawing', 'false');
  await page.waitForSelector('canvas[data-rendered="true"][data-testid="output-sticker-dark"]');
});

test('the share dev page has no axe violations', async ({ page }, testInfo) => {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
  await shot(page, testInfo, 'share-dev');
});

test('arrow keys and swipes move between the three layouts', async ({ page }, testInfo) => {
  const slider = preview(page);
  await slider.focus();
  await expect(slider).toHaveAttribute('aria-valuetext', 'Route layout, 1 of 3');
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveAttribute('data-layout', 'stats');
  await expect(slider).toHaveAttribute('aria-valuetext', 'Stats layout, 2 of 3');
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveAttribute('data-layout', 'teemo');
  await page.keyboard.press('ArrowRight'); // stops at the end
  await expect(slider).toHaveAttribute('data-layout', 'teemo');
  await page.keyboard.press('ArrowLeft');
  await expect(slider).toHaveAttribute('data-layout', 'stats');
  await expect(slider).toHaveAttribute('data-drawing', 'false');
  await shot(composer(page), testInfo, 'composer-stats');

  // Swipe left to go forward, right to go back.
  const box = await slider.boundingBox();
  if (!box) throw new Error('no preview box');
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.8, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.2, y, { steps: 6 });
  await page.mouse.up();
  await expect(slider).toHaveAttribute('data-layout', 'teemo');
  await page.mouse.move(box.x + box.width * 0.2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, y, { steps: 6 });
  await page.mouse.up();
  await expect(slider).toHaveAttribute('data-layout', 'stats');

  // The chips do the same.
  await composer(page).getByRole('radio', { name: 'Route' }).click();
  await expect(slider).toHaveAttribute('data-layout', 'route');
});

test('the preview is drawn from the card, not the page', async ({ page }) => {
  // The preview canvas is 1080 x 1920 and pine in the corner (graphic style).
  const info = await preview(page)
    .locator('canvas')
    .evaluate((c: HTMLCanvasElement) => {
      const px = c.getContext('2d')?.getImageData(4, 4, 1, 1).data ?? [];
      return { w: c.width, h: c.height, px: [...px] };
    });
  expect(info).toEqual({ w: 1080, h: 1920, px: [0x14, 0x53, 0x2d, 255] });
});

test("the photo style takes the user's photo from the picker", async ({ page }, testInfo) => {
  const c = composer(page);
  await expect(c.getByRole('button', { name: 'Choose photo' })).toHaveCount(0);
  await c.locator('label', { hasText: /^Photo$/ }).click();
  await expect(c.getByRole('button', { name: 'Choose photo' })).toBeVisible();
  await expect(c.getByText('Pick a photo to use as the background.')).toBeVisible();
  const input = c.getByTestId('photo-input');
  await expect(input).toHaveAttribute('accept', 'image/*');
  await expect(input).toHaveAttribute('type', 'file');
  await input.setInputFiles(photoPath);
  await expect(c.getByRole('button', { name: 'Change photo' })).toBeVisible();
  await expect(preview(page)).toHaveAttribute('data-style', 'photo');
  await expect(preview(page)).toHaveAttribute('data-drawing', 'false');
  // The picture is on the canvas: the top-left corner is no longer pine.
  const px = await preview(page)
    .locator('canvas')
    .evaluate((el: HTMLCanvasElement) => [
      ...(el.getContext('2d')?.getImageData(4, 4, 1, 1).data ?? []),
    ]);
  expect(px.slice(0, 3)).not.toEqual([0x14, 0x53, 0x2d]);
  await shot(c, testInfo, 'composer-photo');
});

test('a file that is not a picture is reported, and the graphic card still works', async ({
  page,
}) => {
  const c = composer(page);
  await c.locator('label', { hasText: /^Photo$/ }).click();
  await c.getByTestId('photo-input').setInputFiles({
    name: 'notes.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from('not an image'),
  });
  await expect(c.getByRole('alert')).toHaveText("Couldn't open that photo. Try another one.");
  await c.locator('label', { hasText: /^Graphic$/ }).click();
  await expect(preview(page)).toHaveAttribute('data-style', 'graphic');
});

test('when photo access is refused only the graphic style is offered', async ({
  page,
}, testInfo) => {
  const c = refusedComposer(page);
  await expect(
    c.locator('p:not([role=status])', {
      hasText: 'No photo access. The graphic card works without one.',
    }),
  ).toBeVisible();
  await expect(c.getByRole('radio', { name: 'Photo' })).toHaveCount(0);
  await expect(c.getByRole('radio', { name: 'Graphic' })).toHaveCount(0);
  await expect(c.getByTestId('photo-input')).toHaveCount(0);
  await expect(c.getByRole('button', { name: /photo/i })).toHaveCount(0);
  const slider = c.getByRole('slider', { name: 'Card preview' });
  await expect(slider).toHaveAttribute('data-style', 'graphic');
  await expect(slider).toHaveAttribute('data-layout', 'teemo');
  // Layouts and saving still work.
  await slider.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(slider).toHaveAttribute('data-layout', 'stats');
  await expect(slider).toHaveAttribute('data-style', 'graphic');
  await shot(c, testInfo, 'composer-photo-refused');
});

test('Save image downloads a 1080 x 1920 PNG named for the walk date', async ({ page }) => {
  const c = composer(page);
  const downloadPromise = page.waitForEvent('download');
  await c.getByRole('button', { name: 'Save image' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('offlead-walk-2026-10-27.png');
  const file = await download.path();
  const bytes = await readFile(file);
  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(bytes.readUInt32BE(16)).toBe(1080);
  expect(bytes.readUInt32BE(20)).toBe(1920);
  await expect(c.getByText('Image saved.')).toBeVisible();
});

test('the preview is described for screen readers and named apart from the chips', async ({
  page,
}) => {
  const c = composer(page);
  const slider = preview(page);
  const describedBy = await slider.getAttribute('aria-describedby');
  expect(describedBy).toBeTruthy();
  await expect(page.locator(`[id="${describedBy}"]`).first()).toHaveText(
    'Your route share card: 41 min, 2.9 km, 4,512 steps, 62% green.',
  );
  await expect(c.getByRole('radiogroup', { name: 'Card layouts' })).toBeVisible();
  await expect(c.getByRole('slider', { name: 'Card preview' })).toBeVisible();
});

test('Save image waits for a photo when the photo style is chosen', async ({ page }) => {
  const c = composer(page);
  const save = c.getByRole('button', { name: 'Save image' });
  await expect(save).toBeEnabled();
  await c.locator('label', { hasText: /^Photo$/ }).click();
  await expect(save).toBeDisabled();
  await c.getByTestId('photo-input').setInputFiles(photoPath);
  await expect(save).toBeEnabled();
});

test('closing the picker without a photo turns the composer to the graphic-only path', async ({
  page,
}) => {
  const c = composer(page);
  await c.locator('label', { hasText: /^Photo$/ }).click();
  // What the browser fires when the file dialog is closed with nothing chosen.
  await c.getByTestId('photo-input').dispatchEvent('cancel');
  await expect(
    c.locator('p:not([role=status])', {
      hasText: 'No photo access. The graphic card works without one.',
    }),
  ).toBeVisible();
  await expect(c.getByRole('radio', { name: 'Photo' })).toHaveCount(0);
  await expect(preview(page)).toHaveAttribute('data-style', 'graphic');
  await expect(c.getByRole('button', { name: 'Save image' })).toBeEnabled();
});

test('the page does not scroll sideways', async ({ page }) => {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});
