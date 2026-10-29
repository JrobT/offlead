import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { evidence } from './evidence';

// T5 spike on the web: navigator.geolocation (geo.web.ts), Dexie saves and
// the GeoJSON export, with mocked fixes walking north about 4.4 m at a time.
const START = { latitude: 51.45953, longitude: -0.14163, accuracy: 5 };
const STEPS = 8;

test.use({ permissions: ['geolocation'], geolocation: START });

const statValue = (page: Page, label: string) =>
  page.locator('dt', { hasText: label }).locator('xpath=following-sibling::dd[1]');
const statSub = (page: Page, label: string) =>
  page.locator('dt', { hasText: label }).locator('xpath=following-sibling::dd[2]');

test('records fixes, saves them to Dexie and exports GeoJSON', async ({
  page,
  context,
}, testInfo) => {
  // The backup timer below is 5 s of the page's clock: jump over it instead of waiting it out.
  await page.clock.install();
  await page.goto('/dev/record');
  await expect(page.getByRole('heading', { name: 'Screen-off recording' })).toBeVisible();
  await expect(page.getByText('On the web, recording needs the screen on.')).toBeVisible();

  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('status')).toHaveText('Recording');
  for (let i = 1; i <= STEPS; i++) {
    await context.setGeolocation({ ...START, latitude: START.latitude + i * 0.00004 });
    await expect(statValue(page, 'Points')).toHaveText(String(i + 1));
  }
  // The backup timer saves within 5 s even when no new fix arrives.
  await page.clock.fastForward(5_500);
  await expect(statSub(page, 'Points')).toHaveText(`saved ${STEPS + 1}`, { timeout: 8000 });
  await evidence(page, testInfo, 'record-spike-recording');

  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('status')).toHaveText('Stopped');
  await expect(statValue(page, 'Distance')).toHaveText('0.04 km');

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export GeoJSON' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^walk-[0-9a-f-]{36}\.geojson$/);
  const geojson = JSON.parse(await readFile(await file.path(), 'utf8'));
  const feature = geojson.features[0];
  expect(feature.geometry.coordinates).toHaveLength(STEPS + 1);
  expect(feature.geometry.coordinates[0]).toEqual([START.longitude, START.latitude]);
  expect(feature.properties.times).toHaveLength(STEPS + 1);
  await evidence(page, testInfo, 'record-spike-stopped');
});
