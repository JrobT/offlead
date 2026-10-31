// My places (T36): private pins kept on the phone, drawn on the map, written to the GPX file as
// waypoints and wiped by "Delete all data". London fixtures only (Clapham Common); the basemap is
// the fixture tiles (map-support.ts) and the fixes come from geo-support.ts on the fake clock.
// Evidence (EVIDENCE_TASK=T36) is taken at 375 px, in light and dark, and at 130% and 200% text.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Download, type Page, type TestInfo } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { historyStrings } from '../src/features/history/historyStrings';
import { placeStrings } from '../src/features/places/placeStrings';
import { settingsStrings } from '../src/features/settings/settingsStrings';
import { fixtureDraft, fixtureFinished, fixtureLoop } from '../src/features/summary/fixtures';
import { WALKING_PATH } from '../src/features/walking/paths';
import { walkingStrings } from '../src/features/walking/walkingStrings';
import { installFakeGeolocation } from './geo-support';
import { stubBasemap } from './map-support';
import { settled } from './motion-support';

const PHONE = { width: 375, height: 812 };
const T0 = Date.UTC(2026, 9, 30, 9, 0, 0);
const d = placeStrings.dialog;

interface PlaceRow {
  id: string;
  lat: number;
  lng: number;
  label: string;
  createdAt: number;
}

// -- helpers ---------------------------------------------------------------------------

/** A viewport screenshot (a full-page one would clear the WebGL canvas), kept as evidence. */
async function shot(page: Page, testInfo: TestInfo, name: string, clocked = false) {
  const task = process.env.EVIDENCE_TASK;
  if (!task) return;
  await page.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
  if (clocked) await page.clock.runFor(100);
  else await page.waitForTimeout(400);
  const file = `${name}--${testInfo.project.name}.png`;
  const body = await page.screenshot();
  const dir = path.resolve(import.meta.dirname, '../../../docs/evidence', task);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, file), body);
  await testInfo.attach(file, { body, contentType: 'image/png' });
}

/** Lets the map fetch its tiles (real time) and draw them (the page's fake clock). */
async function settleMap(page: Page) {
  if (!process.env.EVIDENCE_TASK) return;
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(150);
    await page.clock.runFor(250);
  }
}

const scale = (page: Page, percent: number) =>
  page.addStyleTag({ content: `html { font-size: ${percent}% !important; }` });

/** Waits for the app's database to be open at schema 3 (the places table exists). */
async function dbReady(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await indexedDB.databases()).some((db) => db.name === 'offlead' && (db.version ?? 0) >= 3),
      ),
    )
    .toBe(true);
}

/** Replaces the walks, loops and places in the app's database (a draft is stored as v2 does). */
async function seed(
  page: Page,
  data: { walks?: unknown[]; places?: PlaceRow[]; draft?: unknown },
): Promise<void> {
  await dbReady(page);
  await page.evaluate(
    (arg) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('offlead');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const h = open.result;
          const tx = h.transaction(['walks', 'loops', 'places'], 'readwrite');
          tx.objectStore('walks').clear();
          tx.objectStore('loops').put(arg.loop);
          tx.objectStore('places').clear();
          for (const w of arg.walks) tx.objectStore('walks').put(w);
          if (arg.draft) tx.objectStore('walks').put({ ...(arg.draft as object), recording: 1 });
          for (const p of arg.places) tx.objectStore('places').put(p);
          tx.oncomplete = () => {
            h.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { walks: data.walks ?? [], places: data.places ?? [], draft: data.draft, loop: fixtureLoop },
  );
}

async function readPlaces(page: Page): Promise<PlaceRow[]> {
  await dbReady(page);
  return page.evaluate(
    () =>
      new Promise<PlaceRow[]>((resolve, reject) => {
        const open = indexedDB.open('offlead');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const h = open.result;
          const all = h.transaction('places').objectStore('places').getAll();
          all.onsuccess = () => {
            h.close();
            resolve(all.result as PlaceRow[]);
          };
          all.onerror = () => reject(all.error);
        };
      }),
  );
}

async function read(download: Download): Promise<string> {
  return readFile((await download.path())!, 'utf8');
}

const wpts = (gpx: string) =>
  [...gpx.matchAll(/<wpt [^>]*>.*?<name>(.*?)<\/name><\/wpt>/g)].map((m) => m[1]);

const walking = (page: Page) => page.getByTestId('walking-screen');
const walkMap = (page: Page) => page.getByTestId('walk-map');
const dialog = (page: Page) => page.getByTestId('place-dialog');

// -- 1. on a walk ------------------------------------------------------------------------

// A free walk (a resumed draft with no loop) half way round a loop on Clapham Common.
const draft = fixtureDraft('t36-free', { loopId: null, fraction: 0.5, startT: T0 - 3 * 3_600_000 });
const lastFix = draft.track.at(-1)!;

test.describe('on a walk', () => {
  test.beforeEach(async ({ page }) => {
    await stubBasemap(page);
    await installFakeGeolocation(page);
    await page.clock.install({ time: T0 });
    await page.setViewportSize(PHONE);
    await page.emulateMedia({ reducedMotion: 'reduce' });
  });

  /** Resumes the free walk, with the phone where the draft's track ended and the clock held. */
  async function resumeFreeWalk(page: Page, percent = 100) {
    await page.goto('/');
    await seed(page, { draft });
    await page.goto(WALKING_PATH);
    await page.evaluate((f) => window.__geo.set({ ...f, t: Date.now() }), {
      lat: lastFix.lat,
      lng: lastFix.lng,
      accuracy: 5,
    });
    if (percent !== 100) await scale(page, percent);
    await page.getByRole('button', { name: walkingStrings.recovery.resume }).click();
    await expect(walking(page)).toHaveAttribute('data-status', 'recording');
    const now = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(now + 1_000);
    await page.evaluate((f) => window.__geo.emit({ ...f, t: Date.now() }), {
      lat: lastFix.lat,
      lng: lastFix.lng,
      accuracy: 5,
    });
    await expect(page.getByTestId('gps-weak')).toHaveCount(0);
    // Let the clock run: react-aria draws a dialog on a frame, and a held clock never gives it one.
    await page.clock.resume();
  }

  /** Runs the page's clock on until the map has drawn `count` place pins (it has an `idle`). */
  async function pinsDrawn(page: Page, count: number) {
    for (let i = 0; i < 40; i++) {
      if ((await walkMap(page).getAttribute('data-places-rendered')) === String(count)) return;
      await page.waitForTimeout(100);
      await page.clock.runFor(250);
    }
    await expect(walkMap(page)).toHaveAttribute('data-places-rendered', String(count));
  }

  /** Where a place is, in page pixels (the map reports it in its own). */
  async function pinAt(page: Page) {
    const at = (await walkMap(page).getAttribute('data-places-at'))!.split(',').map(Number);
    const box = (await walkMap(page).boundingBox())!;
    return { x: box.x + at[0]!, y: box.y + at[1]! };
  }

  /**
   * Taps the pin until its dialog opens. A tap while the style is being swapped (the theme
   * change just before) finds no layer yet and does nothing, and the map's `idle` count can still
   * read the old pin: so each try reads where the pin is now, taps, and lets the page's clock run.
   */
  async function tapPin(page: Page) {
    await expect(async () => {
      const pin = await pinAt(page);
      await page.mouse.click(pin.x, pin.y);
      await page.clock.runFor(250);
      await expect(dialog(page)).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
  }

  test('drops a place at my position, shows it, renames it and deletes it', async ({
    page,
  }, testInfo) => {
    // Anything that is not a plain read of the basemap (the Worker, a POST, a beacon) is a leak.
    const requests: string[] = [];
    page.on('request', (r) => {
      if (r.method() !== 'GET' || /:8787\/|workers\.dev/.test(r.url())) requests.push(r.url());
    });
    await resumeFreeWalk(page);
    const button = page.getByTestId('add-place');
    await expect(button).toBeVisible();
    await expect(button).toHaveAccessibleName(placeStrings.addHere);
    // The same 48 px as the map's other controls, above the credits "i".
    const box = (await button.boundingBox())!;
    expect(box.width).toBe(48);
    expect(box.height).toBe(48);
    const credits = (await page.getByTestId('credits-button').boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(credits.y);
    await settleMap(page);
    await shot(page, testInfo, 'walk-add-button-light', true);

    // -- add --
    const before = requests.length;
    await button.click();
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByText(d.privacy)).toBeVisible();
    // The dialog sits at the top, so a phone's keyboard never covers it.
    expect((await dialog(page).boundingBox())!.y).toBeLessThan(200);
    await shot(page, testInfo, 'dialog-new-light', true);
    await page.getByRole('button', { name: 'Good bin' }).click();
    await expect(page.getByTestId('place-label')).toHaveValue('Good bin');
    await page.getByRole('button', { name: d.save }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(page.getByTestId('place-live')).toHaveText('Place saved.');
    // The walk goes on: the dialog never paused or ended it.
    await expect(walking(page)).toHaveAttribute('data-status', 'recording');
    await expect(button).toBeFocused();

    const rows = await readPlaces(page);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ label: 'Good bin' });
    // At the walker's position (the last fix), to the metre.
    expect(rows[0]!.lat).toBeCloseTo(lastFix.lat, 5);
    expect(rows[0]!.lng).toBeCloseTo(lastFix.lng, 5);
    await expect(walkMap(page)).toHaveAttribute('data-places', '1');
    await pinsDrawn(page, 1);
    await settleMap(page);
    await shot(page, testInfo, 'walk-place-on-map-light', true);
    // Nothing was sent anywhere to make it.
    expect(requests.slice(before)).toEqual([]);

    // The dark theme redraws the pin in its own colours (the style is swapped, then we are back).
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(walkMap(page)).toHaveAttribute('data-theme-resolved', 'dark');
    await pinsDrawn(page, 1);
    await settleMap(page);
    await shot(page, testInfo, 'walk-place-on-map-dark', true);
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(walkMap(page)).toHaveAttribute('data-theme-resolved', 'light');
    await pinsDrawn(page, 1);

    // -- tap it to change it --
    await tapPin(page);
    await expect(page.getByRole('heading', { name: d.editTitle })).toBeVisible();
    await expect(page.getByTestId('place-label')).toHaveValue('Good bin');
    await page.getByTestId('place-label').fill('Bin with bags');
    await page.getByRole('button', { name: d.save }).click();
    await expect(dialog(page)).toBeHidden();
    expect((await readPlaces(page))[0]).toMatchObject({ label: 'Bin with bags' });
    await expect(page.getByTestId('place-live')).toHaveText('Place changed.');

    // -- delete it, after asking --
    await tapPin(page);
    await shot(page, testInfo, 'dialog-edit-light', true);
    await page.getByRole('button', { name: d.delete }).click();
    await expect(page.getByText(d.confirmDelete)).toBeVisible();
    await expect(page.getByRole('button', { name: d.keep })).toBeFocused();
    await page.getByRole('button', { name: d.keep }).click();
    expect(await readPlaces(page)).toHaveLength(1);
    await page.getByRole('button', { name: d.delete }).click();
    await page.getByTestId('place-delete-confirm').getByRole('button', { name: d.delete }).click();
    await expect(dialog(page)).toBeHidden();
    expect(await readPlaces(page)).toEqual([]);
    await expect(walkMap(page)).toHaveAttribute('data-places', '0');
    await expect(page.getByTestId('place-live')).toHaveText('Place deleted.');
    await pinsDrawn(page, 0);
  });

  test('press and hold on the map drops a place there; a drag does not', async ({
    page,
  }, testInfo) => {
    await resumeFreeWalk(page);
    const box = (await walkMap(page).boundingBox())!;
    // A spot well away from the walker's dot (which the camera keeps near the middle).
    const x = box.x + box.width * 0.2;
    const y = box.y + box.height * 0.25;

    // A drag past the slop is not a hold, however long it takes.
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y + 40, { steps: 4 });
    await page.clock.fastForward(1_000);
    await page.mouse.up();
    await expect(dialog(page)).toBeHidden();

    // A tap is not a hold.
    await page.mouse.click(x, y);
    await page.clock.fastForward(1_000);
    await expect(dialog(page)).toBeHidden();

    // Holding still is.
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.clock.fastForward(700);
    await expect(dialog(page)).toBeVisible();
    await page.mouse.up();
    await page.getByTestId('place-label').fill('Gate sticks');
    await page.getByRole('button', { name: d.save }).click();
    await expect(dialog(page)).toBeHidden();
    const rows = await readPlaces(page);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ label: 'Gate sticks' });
    // Not at the walker's position: where the finger was, to the north-west of it.
    expect(rows[0]!.lat).toBeGreaterThan(lastFix.lat);
    expect(rows[0]!.lng).toBeLessThan(lastFix.lng);

    // Away from the walker's dot the pin shows plainly, in both themes.
    await pinsDrawn(page, 1);
    await settleMap(page);
    await shot(page, testInfo, 'map-place-pin-light', true);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(walkMap(page)).toHaveAttribute('data-theme-resolved', 'dark');
    await pinsDrawn(page, 1);
    await settleMap(page);
    await shot(page, testInfo, 'map-place-pin-dark', true);
  });

  test('the crosshair drops a place at the map centre, with no long press (A1-M6)', async ({
    page,
  }) => {
    await resumeFreeWalk(page);
    await page.getByTestId('drop-place-toggle').click();
    await expect(page.getByTestId('drop-place-crosshair')).toBeVisible();
    // Escape backs out without a dialog.
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('drop-place-crosshair')).toBeHidden();
    await expect(dialog(page)).toBeHidden();

    // Keyboard only: toggle, confirm.
    await page.getByTestId('drop-place-toggle').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('drop-place-confirm')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toBeVisible();
    await page.getByTestId('place-label').fill('Good bin');
    await page.getByRole('button', { name: d.save }).click();
    await expect(dialog(page)).toBeHidden();

    const rows = await readPlaces(page);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ label: 'Good bin' });
    // The camera keeps the walker near the middle, so the centre is close to them.
    expect(Math.abs(rows[0]!.lat - lastFix.lat)).toBeLessThan(0.01);
    expect(Math.abs(rows[0]!.lng - lastFix.lng)).toBeLessThan(0.01);
  });

  test('a walker with no place yet can still cancel, and nothing is kept', async ({ page }) => {
    await resumeFreeWalk(page);
    await page.getByTestId('add-place').click();
    await page.getByTestId('place-label').fill('Oops');
    await page.getByRole('button', { name: d.cancel }).click();
    await expect(dialog(page)).toBeHidden();
    expect(await readPlaces(page)).toEqual([]);
    // An empty name is asked for, not saved.
    await page.getByTestId('add-place').click();
    await page.getByRole('button', { name: d.save }).click();
    await expect(page.getByRole('alert').filter({ hasText: d.empty })).toBeVisible();
    expect(await readPlaces(page)).toEqual([]);
  });

  for (const percent of [130, 200]) {
    test(`at ${percent}% text the dialog is whole and Save is reachable`, async ({
      page,
    }, testInfo) => {
      await resumeFreeWalk(page, percent);
      await page.getByTestId('add-place').click();
      await expect(dialog(page)).toBeVisible();
      await page.getByRole('button', { name: 'Good bin' }).click();
      const save = page.getByRole('button', { name: d.save });
      await save.scrollIntoViewIfNeeded();
      await expect(save).toBeInViewport({ ratio: 1 });
      const hit = await save.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return top !== null && el.contains(top);
      });
      expect(hit, 'Save is covered').toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await shot(page, testInfo, `dialog-${percent}pct`, true);
      await save.click();
      await expect(dialog(page)).toBeHidden();
      expect(await readPlaces(page)).toHaveLength(1);
    });
  }

  test('the dialog passes axe in light and dark', async ({ page }, testInfo) => {
    await resumeFreeWalk(page);
    await page.getByTestId('add-place').click();
    await expect(dialog(page)).toBeVisible();
    await page.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
    await page.clock.resume();
    await page.evaluate(() => document.fonts.ready);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.emulateMedia({ colorScheme: 'dark' });
    await settled(page.locator('body'));
    await shot(page, testInfo, 'dialog-new-dark');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
});

// -- 2. Settings: the list, the export and "Delete all data" -------------------------------------

const walkOne = fixtureFinished('walk-one');
// Places made from the walk's own track: one on the route, one 120 m off it, one far away.
const onTrack = walkOne.track[10]!;
const north = (lat: number, metres: number) => lat + metres / 111_320;
const places: PlaceRow[] = [
  {
    id: 'p-cafe',
    lat: north(onTrack.lat, 120),
    lng: onTrack.lng,
    label: 'Dog-friendly cafe',
    createdAt: Date.UTC(2026, 9, 1),
  },
  {
    id: 'p-gate',
    lat: onTrack.lat,
    lng: onTrack.lng,
    label: 'Gate sticks',
    createdAt: Date.UTC(2026, 9, 5),
  },
  { id: 'p-far', lat: 51.55, lng: -0.3, label: 'Far away bin', createdAt: Date.UTC(2026, 9, 9) },
];

test.describe('Settings and exports', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(PHONE);
  });

  test('lists the places, and a place can be renamed and deleted from the list', async ({
    page,
  }, testInfo) => {
    await page.goto('/');
    await seed(page, { places });
    await page.goto('/settings');
    const section = page.getByTestId('places-section');
    await section.scrollIntoViewIfNeeded();
    await expect(page.getByTestId('places-count')).toHaveText('3 places');
    await expect(page.getByTestId('places-list').getByRole('listitem')).toHaveText([
      'Dog-friendly cafe',
      'Gate sticks',
      'Far away bin',
    ]);
    await expect(section.getByText(/stay on this phone/)).toBeVisible();
    await page.emulateMedia({ colorScheme: 'light' });
    await shot(page, testInfo, 'settings-places-light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await settled(page.locator('body'));
    await shot(page, testInfo, 'settings-places-dark');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.emulateMedia({ colorScheme: 'light' });

    await page.getByRole('button', { name: placeStrings.settings.edit('Gate sticks') }).click();
    await page.getByTestId('place-label').fill('Gate sticks, push hard');
    await page.getByRole('button', { name: d.save }).click();
    await expect(page.getByTestId('places-list').getByRole('listitem').nth(1)).toHaveText(
      'Gate sticks, push hard',
    );
    await page.getByRole('button', { name: placeStrings.settings.edit('Far away bin') }).click();
    await page.getByRole('button', { name: d.delete }).click();
    await page.getByTestId('place-delete-confirm').getByRole('button', { name: d.delete }).click();
    await expect(page.getByTestId('places-count')).toHaveText('2 places');
    expect((await readPlaces(page)).map((p) => p.label).sort()).toEqual([
      'Dog-friendly cafe',
      'Gate sticks, push hard',
    ]);
  });

  for (const percent of [130, 200]) {
    test(`the places list at ${percent}% text fits the screen`, async ({ page }, testInfo) => {
      await page.goto('/');
      await seed(page, {
        places: [
          ...places,
          {
            id: 'p-long',
            lat: 51.46,
            lng: -0.14,
            label: 'A very long name for a bin that is a long way along the footpath',
            createdAt: 5,
          },
        ],
      });
      await page.goto('/settings');
      await scale(page, percent);
      await page.getByTestId('places-section').scrollIntoViewIfNeeded();
      // The screen scrolls, so the whole list need not be in view; each row must fit its width,
      // with its edit button inside the screen, and nothing may push the page sideways.
      const rows = page.getByTestId('places-list').getByRole('listitem');
      for (let i = 0; i < (await rows.count()); i++) {
        const row = rows.nth(i);
        await row.scrollIntoViewIfNeeded();
        const fits = await row.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
        expect(fits, `row ${i} overflows`).toBe(true);
        const edit = (await row.getByRole('button').boundingBox())!;
        expect(edit.x + edit.width).toBeLessThanOrEqual(PHONE.width);
        expect(edit.width).toBeGreaterThanOrEqual(48);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await shot(page, testInfo, `settings-places-${percent}pct`);
    });
  }

  test('one walk’s file carries only the places near its route; all walks carries every place', async ({
    page,
  }, testInfo) => {
    await page.goto('/');
    await seed(page, { walks: [walkOne], places });

    await page.goto('/walks/walk-one');
    const [one] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: historyStrings.detail.exportGpx }).click(),
    ]);
    const single = await read(one);
    // The cafe (120 m off the route) and the gate (on it); not the bin across London.
    expect(wpts(single)).toEqual(['Dog-friendly cafe', 'Gate sticks']);
    expect(single).not.toContain('Far away bin');
    expect(single.indexOf('<wpt ')).toBeLessThan(single.indexOf('<trk>'));
    await keep(one, 'sample-walk-with-places.gpx', testInfo);

    await page.goto('/settings');
    const button = page.getByRole('button', { name: settingsStrings.exportButton });
    const [all] = await Promise.all([page.waitForEvent('download'), button.click()]);
    const everything = await read(all);
    expect(wpts(everything)).toEqual(['Dog-friendly cafe', 'Gate sticks', 'Far away bin']);
    expect(everything.split('<trk>')).toHaveLength(2);
    await keep(all, 'sample-all-walks-with-places.gpx', testInfo);
  });

  test('"Delete all data" removes the places along with the walks', async ({ page }) => {
    await page.goto('/');
    await seed(page, { walks: [walkOne], places });
    await page.goto('/settings');
    await expect(page.getByTestId('places-count')).toHaveText('3 places');
    await page.getByRole('button', { name: settingsStrings.deleteAll.button }).click();
    await page.getByRole('button', { name: settingsStrings.deleteAll.confirm }).click();
    // The page reloads itself and says it is done; the list is empty.
    await expect(page.getByText(settingsStrings.deleteAll.done)).toBeVisible();
    await expect(page.getByTestId('places-empty')).toBeVisible();
    expect(await readPlaces(page)).toEqual([]);
  });
});

/** With EVIDENCE_TASK set, keeps the downloaded file next to the screenshots. */
async function keep(download: Download, name: string, testInfo: TestInfo) {
  const task = process.env.EVIDENCE_TASK;
  if (!task || testInfo.project.name !== 'mobile-light') return;
  const dir = path.resolve(import.meta.dirname, '../../../docs/evidence', task);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, name), await read(download));
}
