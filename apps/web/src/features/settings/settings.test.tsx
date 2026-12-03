import {
  calibratePace,
  DEFAULT_PACE,
  goalToDistance,
  SCHEMA_VERSION,
  type Walk,
} from '@offlead/core';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OffleadDB } from '../../lib/db/schema';
import { resetPlaces } from '../../lib/places';
import {
  currentSettings,
  initSettings,
  resetSettingsStoreForTests,
  updateSettings,
} from '../../lib/settings';

const journal = vi.hoisted(() => ({
  ids: [] as string[],
  list: vi.fn(async () => [...journal.ids]),
  clear: vi.fn(async (id: string) => {
    journal.ids = journal.ids.filter((x) => x !== id);
  }),
}));
vi.mock('../../lib/platform/geo', () => ({
  geo: { journal: { list: journal.list, clear: journal.clear, read: vi.fn(async () => []) } },
}));

// The GPX export hands its file to the platform's share provider: a spy here.
const shareFile = vi.hoisted(() =>
  vi.fn<(file: { blob: Blob; fileName: string }) => Promise<void>>(),
);
vi.mock('../../lib/platform/share', () => ({
  loadShareProvider: async () => ({ shareFile }),
}));

// jsdom can't navigate: the screen's hard reload goes to a spy instead.
const reload = vi.hoisted(() => vi.fn());
vi.mock('./deleteAllData', async (importOriginal) => {
  const real = await importOriginal<typeof import('./deleteAllData')>();
  return { ...real, reloadAfterDelete: () => real.reloadAfterDelete({ replace: reload }) };
});

import { DELETE_DONE_KEY, deleteAllData } from './deleteAllData';
import { parseManualPace, recalibrate } from './paceSettings';
import { SettingsScreen } from './SettingsScreen';
import { settingsStrings as t } from './settingsStrings';

let n = 0;
let db: OffleadDB;

function walk(i: number, metresPerMinute: number): Walk {
  const durationSec = 1800;
  return {
    id: `w${i}`,
    startedAt: 1_000_000 + i * 100_000,
    endedAt: 1_000_000 + i * 100_000 + durationSec * 1000,
    durationSec,
    movingSec: durationSec,
    distanceM: metresPerMinute * 30,
    stepsEst: 0,
    goal: { kind: 'time', minutes: 30 },
    track: [],
    greenShare: 0,
    parksPassed: [],
    newParks: [],
    schemaVersion: SCHEMA_VERSION,
    syncState: 'local',
  };
}

beforeEach(() => {
  db = new OffleadDB(`test-settings-screen-${n++}`);
  localStorage.clear();
  resetSettingsStoreForTests();
  journal.ids = [];
  shareFile.mockReset();
  shareFile.mockResolvedValue(undefined);
  journal.list.mockClear();
  journal.clear.mockClear();
});
afterEach(() => {
  cleanup();
  db.close();
});

describe('pace calibration', () => {
  it('changes the target distance for the same time goal', async () => {
    const goal = { kind: 'time', minutes: 40 } as const;
    const before = goalToDistance(goal, DEFAULT_PACE).target;
    await db.walks.bulkPut([walk(1, 100), walk(2, 100), walk(3, 100)]);
    await initSettings(db);
    const result = await recalibrate(db);
    expect(result.paceSamples).toBe(3);
    const saved = (await db.settings.get('app'))!;
    expect(saved.paceMode).toBe('auto');
    expect(goalToDistance(goal, saved).target).toBeGreaterThan(before);
    expect(saved.metresPerMinute).toBe(calibratePace(await db.walks.toArray()).metresPerMinute);
  });

  it('keeps the standard pace with fewer than 3 walks, and leaves manual alone', async () => {
    await db.walks.bulkPut([walk(1, 100)]);
    await initSettings(db);
    await recalibrate(db);
    expect((await db.settings.get('app'))!.metresPerMinute).toBe(DEFAULT_PACE.metresPerMinute);

    await db.walks.bulkPut([walk(2, 100), walk(3, 100)]);
    await db.settings.update('app', { paceMode: 'manual', metresPerMinute: 55 });
    await recalibrate(db);
    expect((await db.settings.get('app'))!.metresPerMinute).toBe(55);
  });
});

describe('parseManualPace', () => {
  it('accepts values in range, with a decimal comma', () => {
    expect(parseManualPace('80', '0,75')).toEqual({ metresPerMinute: 80, metresPerStep: 0.75 });
  });
  it('rejects empty, junk and out-of-range values', () => {
    expect(parseManualPace('', '0.7')).toBeUndefined();
    expect(parseManualPace('abc', '0.7')).toBeUndefined();
    expect(parseManualPace('10', '0.7')).toBeUndefined();
    expect(parseManualPace('80', '3')).toBeUndefined();
  });
});

describe('deleteAllData', () => {
  it('empties every Dexie table, clears every journal and restores first-run settings', async () => {
    await initSettings(db);
    await db.settings.update('app', { units: 'mi', theme: 'dark' });
    await db.walks.put(walk(1, 80));
    await db.loops.put({ id: 'l1' } as never);
    await db.favourites.put({ loopId: 'l1', savedAt: 1 });
    await db.parksSeen.put({ parkId: 'p1', firstSeenAt: 1, visits: 1 });
    // My places (T36): the walker's private pins are a table too, and go with the rest.
    await db.places.bulkPut([
      { id: 'pl1', lat: 51.46, lng: -0.14, label: 'Good bin', createdAt: 1 },
      { id: 'pl2', lat: 51.47, lng: -0.15, label: 'Gate sticks', createdAt: 2 },
    ]);
    expect(await db.places.count()).toBe(2);
    journal.ids = ['a', 'b'];

    await deleteAllData(db);

    expect(await db.places.count()).toBe(0);
    expect(await db.walks.count()).toBe(0);
    expect(await db.loops.count()).toBe(0);
    expect(await db.favourites.count()).toBe(0);
    expect(await db.parksSeen.count()).toBe(0);
    expect(journal.clear).toHaveBeenCalledWith('a');
    expect(journal.clear).toHaveBeenCalledWith('b');
    expect(journal.ids).toEqual([]);
    // Back to first run: one fresh settings row, defaults, no install id (decision 67).
    expect(await db.settings.count()).toBe(1);
    const fresh = (await db.settings.get('app'))!;
    expect(fresh.units).toBe('km');
    expect(fresh.theme).toBe('system');
    expect(fresh).not.toHaveProperty('installId');
    expect(currentSettings()).toEqual(fresh);
  });

  it('keeps the walker’s usage-counts choice: off stays off (S7, PRIV-06)', async () => {
    const { setUsageCounts, usageCountsEnabled } = await import('../../lib/telemetry');
    await initSettings(db);
    await updateSettings({ shareUsageCounts: false }, db);
    setUsageCounts(false);
    await deleteAllData(db);
    expect(usageCountsEnabled()).toBe(false);
    expect(localStorage.getItem('offlead.usageCounts')).toBe('off');
    expect((await db.settings.get('app'))!.shareUsageCounts).toBe(false);
    expect(currentSettings()?.shareUsageCounts).toBe(false);
    setUsageCounts(true);
  });

  it('keeps usage counts on when they were on', async () => {
    const { usageCountsEnabled } = await import('../../lib/telemetry');
    await initSettings(db);
    await deleteAllData(db);
    expect(usageCountsEnabled()).toBe(true);
    expect(localStorage.getItem('offlead.usageCounts')).toBeNull();
    expect((await db.settings.get('app'))!.shareUsageCounts).toBeUndefined();
  });

  it('leaves the data alone if a journal cannot be cleared', async () => {
    await initSettings(db);
    await db.walks.put(walk(1, 80));
    journal.ids = ['a'];
    journal.clear.mockRejectedValueOnce(new Error('boom'));
    await expect(deleteAllData(db)).rejects.toThrow('boom');
    expect(await db.walks.count()).toBe(1);
  });
});

describe('SettingsScreen', () => {
  // The screen reaches the app database lazily; point that at the test one.
  async function open() {
    const schema = await import('../../lib/db/schema');
    await schema.db.settings.clear();
    await schema.db.walks.clear();
    await schema.db.places.clear();
    resetPlaces();
    await initSettings(schema.db);
    render(
      <MemoryRouter>
        <SettingsScreen />
      </MemoryRouter>,
    );
    return schema.db;
  }

  it('switches units and republishes them', async () => {
    const appDb = await open();
    fireEvent.click(await screen.findByRole('radio', { name: t.units.mi }));
    await waitFor(() => expect(currentSettings()?.units).toBe('mi'));
    expect((await appDb.settings.get('app'))!.units).toBe('mi');
  });

  it('switches anonymous usage counts off and on, saves the choice and mirrors it', async () => {
    const appDb = await open();
    const { usageCountsEnabled } = await import('../../lib/telemetry');
    expect(usageCountsEnabled()).toBe(true);
    fireEvent.click(await screen.findByRole('radio', { name: t.usage.off }));
    await waitFor(() => expect(currentSettings()?.shareUsageCounts).toBe(false));
    expect((await appDb.settings.get('app'))!.shareUsageCounts).toBe(false);
    expect(usageCountsEnabled()).toBe(false);
    expect(localStorage.getItem('offlead.usageCounts')).toBe('off');
    expect(screen.getByText(t.usageOff)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: t.usage.on }));
    await waitFor(() => expect(currentSettings()?.shareUsageCounts).toBe(true));
    expect(usageCountsEnabled()).toBe(true);
    expect(localStorage.getItem('offlead.usageCounts')).toBeNull();
  });

  it('saves a manual pace and shows an error for a bad one', async () => {
    const appDb = await open();
    fireEvent.click(await screen.findByRole('radio', { name: t.paceMode.manual }));
    const perMinute = await screen.findByLabelText(t.perMinuteLabel.km);
    fireEvent.change(perMinute, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: t.paceSave }));
    expect(await screen.findByText(/Pick 40 to 140/)).toBeTruthy();
    fireEvent.change(perMinute, { target: { value: '90' } });
    fireEvent.click(screen.getByRole('button', { name: t.paceSave }));
    await screen.findByText(t.paceSaved);
    const saved = (await appDb.settings.get('app'))!;
    expect(saved).toMatchObject({ metresPerMinute: 90, paceMode: 'manual' });
  });

  describe('walking pace by units', () => {
    async function openManual(
      units: 'km' | 'mi',
      pace?: { metresPerMinute: number; metresPerStep: number },
    ) {
      const schema = await import('../../lib/db/schema');
      await schema.db.settings.clear();
      await schema.db.walks.clear();
      await initSettings(schema.db);
      await updateSettings({ units, paceMode: 'manual', ...pace }, schema.db);
      render(
        <MemoryRouter>
          <SettingsScreen />
        </MemoryRouter>,
      );
      return schema.db;
    }
    const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

    it('labels and fills the fields in kilometres as metres', async () => {
      await openManual('km');
      await screen.findByLabelText('Metres per minute');
      expect(field('Metres per minute').value).toBe('72');
      expect(field('Metres per step').value).toBe('0.7');
      expect(screen.queryByLabelText('Miles per hour')).toBeNull();
    });

    it('labels and fills the fields in miles as mph and inches', async () => {
      await openManual('mi');
      await screen.findByLabelText('Miles per hour');
      expect(field('Miles per hour').value).toBe('2.7');
      expect(field('Inches per step').value).toBe('28');
      expect(screen.queryByText('Metres per minute')).toBeNull();
      expect(screen.queryByText('Metres per step')).toBeNull();
    });

    it('saves an unchanged form without moving the stored pace', async () => {
      const appDb = await openManual('mi', { metresPerMinute: 72.3456, metresPerStep: 0.7123 });
      await screen.findByLabelText('Miles per hour');
      fireEvent.click(screen.getByRole('button', { name: t.paceSave }));
      await screen.findByText(t.paceSaved);
      expect(await appDb.settings.get('app')).toMatchObject({
        metresPerMinute: 72.3456,
        metresPerStep: 0.7123,
        paceMode: 'manual',
      });
    });

    it('saves mph and inches as metres', async () => {
      const appDb = await openManual('mi');
      await screen.findByLabelText('Miles per hour');
      fireEvent.change(field('Miles per hour'), { target: { value: '3' } });
      fireEvent.change(field('Inches per step'), { target: { value: '30' } });
      fireEvent.click(screen.getByRole('button', { name: t.paceSave }));
      await screen.findByText(t.paceSaved);
      const saved = (await appDb.settings.get('app'))!;
      expect(saved.metresPerMinute).toBeCloseTo(80.4672, 4);
      expect(saved.metresPerStep).toBeCloseTo(0.762, 4);
    });

    it('says what is wrong in miles, with the limits in miles', async () => {
      const appDb = await openManual('mi');
      await screen.findByLabelText('Miles per hour');
      fireEvent.change(field('Miles per hour'), { target: { value: '72' } });
      fireEvent.click(screen.getByRole('button', { name: t.paceSave }));
      expect(
        await screen.findByText('Pick 1.5 to 5.2 miles per hour and 16 to 43 inches per step.'),
      ).toBeTruthy();
      expect((await appDb.settings.get('app'))!.metresPerMinute).toBe(72);
    });

    it('converts the open form when the units change, and back without drifting', async () => {
      const appDb = await openManual('km');
      await screen.findByLabelText('Metres per minute');

      fireEvent.click(screen.getByRole('radio', { name: t.units.mi }));
      await screen.findByLabelText('Miles per hour');
      expect(field('Miles per hour').value).toBe('2.7');
      expect(field('Inches per step').value).toBe('28');

      fireEvent.click(screen.getByRole('radio', { name: t.units.km }));
      await screen.findByLabelText('Metres per minute');
      expect(field('Metres per minute').value).toBe('72');
      expect(field('Metres per step').value).toBe('0.7');
      fireEvent.click(screen.getByRole('button', { name: t.paceSave }));
      await screen.findByText(t.paceSaved);
      expect(await appDb.settings.get('app')).toMatchObject({
        metresPerMinute: 72,
        metresPerStep: 0.7,
      });
    });

    it('converts a value typed but not saved when the units change', async () => {
      await openManual('km');
      await screen.findByLabelText('Metres per minute');
      fireEvent.change(field('Metres per minute'), { target: { value: '90' } });
      fireEvent.click(screen.getByRole('radio', { name: t.units.mi }));
      await screen.findByLabelText('Miles per hour');
      await waitFor(() => expect(field('Miles per hour').value).toBe('3.4'));
    });
  });

  it('links to the privacy policy and terms', async () => {
    await open();
    expect(screen.getByRole('link', { name: t.privacy }).getAttribute('href')).toBe('/privacy');
    expect(screen.getByRole('link', { name: t.terms }).getAttribute('href')).toBe('/terms');
  });

  it('ends with "Offlead is made by" and the PropaApps mark, quiet and not a link (B1)', async () => {
    await open();
    const main = screen.getByRole('main');
    const footer = main.querySelector('footer')!;
    expect(footer.textContent).toBe('Offlead is made by');
    expect(footer.querySelector('p')!.className).toContain('text-text-muted');
    expect(footer.querySelector('a')).toBeNull();
    // One image, named once; nothing else on the screen says PropaApps.
    expect(screen.getAllByRole('img', { name: 'PropaApps' })).toHaveLength(1);
    expect(footer.querySelector('svg[role="img"]')).toBeTruthy();
    expect(footer.parentElement!.lastElementChild).toBe(footer);
  });

  it('exports every walk as one GPX file', async () => {
    const appDb = await open();
    await appDb.walks.bulkPut([walk(1, 80), walk(2, 80)]);
    fireEvent.click(await screen.findByRole('button', { name: t.exportButton }));
    await waitFor(() => expect(shareFile).toHaveBeenCalledTimes(1));
    const file = shareFile.mock.calls[0]![0];
    expect(file.fileName).toMatch(/^offlead-walks-\d{4}-\d{2}-\d{2}\.gpx$/);
    const gpx = await file.blob.text();
    expect(gpx.split('<trk>').length - 1).toBe(2);
    expect(screen.queryByText(t.exportEmpty)).toBeNull();
    expect(screen.queryByText(t.exportError)).toBeNull();
  });

  it('says so when there are no walks to export', async () => {
    await open();
    fireEvent.click(await screen.findByRole('button', { name: t.exportButton }));
    expect(await screen.findByText(t.exportEmpty)).toBeTruthy();
    expect(shareFile).not.toHaveBeenCalled();
  });

  it('says so, in plain words, when the file could not be made', async () => {
    const appDb = await open();
    await appDb.walks.put(walk(1, 80));
    shareFile.mockRejectedValueOnce(new Error('disk full'));
    fireEvent.click(await screen.findByRole('button', { name: t.exportButton }));
    expect(await screen.findByText(t.exportError)).toBeTruthy();
  });

  it('asks first, keeps everything on cancel, and wipes on confirm', async () => {
    const appDb = await open();
    await appDb.walks.put(walk(1, 80));
    await appDb.places.put({ id: 'pl1', lat: 51.46, lng: -0.14, label: 'Good bin', createdAt: 1 });
    journal.ids = ['j1'];

    fireEvent.click(screen.getByRole('button', { name: t.deleteAll.button }));
    expect(await screen.findByText(t.deleteAll.prompt)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.deleteAll.cancel }));
    await waitFor(() => expect(screen.queryByText(t.deleteAll.prompt)).toBeNull());
    expect(await appDb.walks.count()).toBe(1);
    expect(await appDb.places.count()).toBe(1);
    expect(journal.clear).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: t.deleteAll.button }));
    await screen.findByText(t.deleteAll.prompt);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t.deleteAll.confirm }));
    });
    expect(await screen.findByText(t.deleteAll.done)).toBeTruthy();
    expect(await appDb.walks.count()).toBe(0);
    expect(await appDb.places.count()).toBe(0);
    expect(journal.clear).toHaveBeenCalledWith('j1');
    // A hard reload follows (S8), and the reloaded screen says it is done.
    expect(reload).toHaveBeenCalledWith('/settings');
    expect(sessionStorage.getItem(DELETE_DONE_KEY)).toBe('1');
    cleanup();
    await open();
    expect(screen.getByText(t.deleteAll.done)).toBeTruthy();
    // After the reload nothing would say it: focus takes a screen reader to it (A1).
    expect(document.activeElement).toBe(screen.getByText(t.deleteAll.done));
    expect(sessionStorage.getItem(DELETE_DONE_KEY)).toBeNull();
  });
});
