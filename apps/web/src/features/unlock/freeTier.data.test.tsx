// The free tier on the data screens: history beyond 5 walks, stats, GPX export (one walk and all
// walks), saved places beyond 3. Each shows its chip, withholds what is locked, and a tap opens the
// paywall for that feature.
import { SCHEMA_VERSION, type Walk } from '@offlead/core';
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../lib/db/schema';
import { resetPlaces } from '../../lib/places';
import { fixtureFinished, fixtureLoop } from '../summary/fixtures';
import { historyStrings } from '../history/historyStrings';
import { WALK_DETAIL_PATH, walkDetailPath } from '../history/paths';
import { WalkDetail } from '../history/WalkDetail';
import { WalksScreen } from '../history/WalksScreen';
import { PlaceDialog } from '../places/PlaceDialog';
import { placeStrings } from '../places/placeStrings';
import { usePlaceTools } from '../places/usePlaceTools';
import { SettingsScreen } from '../settings/SettingsScreen';
import { StatsScreen } from '../stats/StatsScreen';
import { closePaywall, usePaywall } from './paywallStore';

vi.mock(
  '../../lib/entitlement/useEntitlement',
  async () => (await import('./freeTierMock')).freeEntitlementModule,
);

const shareFile = vi.hoisted(() =>
  vi.fn<(file: { blob: Blob; fileName: string }) => Promise<void>>(),
);
vi.mock('../../lib/platform/share', () => ({
  loadShareProvider: async () => ({ shareFile }),
}));

const paywall = () => renderHook(() => usePaywall()).result;
const chip = (name: string) =>
  screen.getByRole('button', { name: `${name}, locked. Opens Offlead Unlock.` });

const walk = (id: string, startedAt: number): Walk => ({
  id,
  startedAt,
  endedAt: startedAt + 41 * 60_000,
  durationSec: 41 * 60,
  movingSec: 41 * 60,
  distanceM: 2900,
  stepsEst: 3800,
  goal: { kind: 'time', minutes: 40 },
  track: [
    { lat: 51.5, lng: -0.1, t: startedAt, accuracy: 5 },
    { lat: 51.51, lng: -0.09, t: startedAt + 1000, accuracy: 5 },
  ],
  greenShare: 0.5,
  parksPassed: [],
  newParks: [],
  schemaVersion: SCHEMA_VERSION,
  syncState: 'local',
});

beforeEach(async () => {
  closePaywall();
  shareFile.mockReset();
  shareFile.mockResolvedValue(undefined);
  await Promise.all([
    db.walks.clear(),
    db.favourites.clear(),
    db.loops.clear(),
    db.places.clear(),
    db.settings.clear(),
  ]);
  resetPlaces();
});
afterEach(() => {
  cleanup();
  closePaywall();
});

describe('free tier: history', () => {
  const DAY = 86_400_000;
  const seed = (n: number) =>
    db.walks.bulkPut(Array.from({ length: n }, (_, i) => walk(`w${i}`, 1_000_000 + i * DAY)));
  const renderWalks = () =>
    render(
      <MemoryRouter initialEntries={['/walks']}>
        <Routes>
          <Route path="/walks" element={<WalksScreen />} />
        </Routes>
      </MemoryRouter>,
    );

  it('lists the 5 newest walks only, with a lock chip under them', async () => {
    await seed(8);
    renderWalks();
    expect(await screen.findAllByTestId('walk-row')).toHaveLength(5);
    expect(screen.getByText(historyStrings.unlock.lockedRow)).toBeTruthy();
    const state = paywall();
    fireEvent.click(chip('History'));
    expect(state.current.feature).toBe('history');
  });

  it('lists exactly 5 walks with no lock chip', async () => {
    await seed(5);
    renderWalks();
    expect(await screen.findAllByTestId('walk-row')).toHaveLength(5);
    expect(screen.queryByTestId('lock-chip')).toBeNull();
  });

  it('keeps the newest walks, not the oldest', async () => {
    await seed(7);
    renderWalks();
    const rows = await screen.findAllByTestId('walk-row');
    const hrefs = rows.map((r) => r.getAttribute('href'));
    expect(hrefs).toContain('/walks/w6');
    expect(hrefs).not.toContain('/walks/w0');
  });
});

describe('free tier: stats', () => {
  it('shows the lock chip and no dashboard, even with walks', async () => {
    await db.walks.put(walk('a', Date.now()));
    render(
      <MemoryRouter>
        <StatsScreen />
      </MemoryRouter>,
    );
    await screen.findByText('Stats are part of Offlead Unlock');
    expect(screen.queryByTestId('stat-walks')).toBeNull();
    const state = paywall();
    fireEvent.click(chip('Stats'));
    expect(state.current.feature).toBe('stats');
  });
});

describe('free tier: GPX export', () => {
  it('walk detail: no export button, a lock chip, and nothing is shared', async () => {
    await db.loops.put(fixtureLoop);
    await db.walks.put(fixtureFinished('w1', { durationSec: 41 * 60 }));
    render(
      <MemoryRouter initialEntries={[walkDetailPath('w1')]}>
        <Routes>
          <Route path={WALK_DETAIL_PATH} element={<WalkDetail />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByText(historyStrings.gpx.locked);
    expect(screen.queryByRole('button', { name: historyStrings.detail.exportGpx })).toBeNull();
    const state = paywall();
    fireEvent.click(chip('GPX export'));
    expect(state.current.feature).toBe('gpx');
    expect(shareFile).not.toHaveBeenCalled();
  });

  it('settings: no export-all button, a lock chip', async () => {
    render(
      <MemoryRouter>
        <SettingsScreen />
      </MemoryRouter>,
    );
    await screen.findByText(historyStrings.gpx.locked);
    expect(screen.queryByRole('button', { name: 'Export all walks (GPX)' })).toBeNull();
    const state = paywall();
    fireEvent.click(chip('GPX export'));
    expect(state.current.feature).toBe('gpx');
  });
});

describe('free tier: saved places', () => {
  const place = (i: number) => ({
    id: `p${i}`,
    lat: 51.46,
    lng: -0.14,
    label: `Place ${i}`,
    createdAt: i,
  });
  function Tools() {
    const tools = usePlaceTools();
    return (
      <>
        <button type="button" onClick={() => tools.addAt({ lat: 51.46, lng: -0.14 })}>
          drop
        </button>
        <button type="button" onClick={() => tools.mapProps.onPlacePress('p0')}>
          tap
        </button>
        <output data-testid="count">{tools.places.length}</output>
        {tools.dialog}
      </>
    );
  }
  const openTools = async (count: number) => {
    await db.places.bulkPut(Array.from({ length: count }, (_, i) => place(i)));
    render(<Tools />);
    await waitFor(() => expect(screen.getByTestId('count').textContent).toBe(String(count)));
  };

  it('the 3rd place can be saved', async () => {
    await openTools(2);
    fireEvent.click(screen.getByText('drop'));
    expect(screen.getByRole('button', { name: placeStrings.dialog.save })).toBeTruthy();
    expect(screen.queryByTestId('lock-chip')).toBeNull();
  });

  it('the 4th place is locked: no Save, a lock chip, nothing saved', async () => {
    await openTools(3);
    fireEvent.click(screen.getByText('drop'));
    expect(screen.queryByRole('button', { name: placeStrings.dialog.save })).toBeNull();
    const state = paywall();
    fireEvent.click(chip('Saved places'));
    expect(state.current.feature).toBe('places');
    expect(await db.places.count()).toBe(3);
  });

  it('a saved place can still be renamed and deleted at the limit', async () => {
    await openTools(3);
    fireEvent.click(screen.getByText('tap'));
    expect(screen.getByRole('button', { name: placeStrings.dialog.save })).toBeTruthy();
    expect(screen.getByRole('button', { name: placeStrings.dialog.delete })).toBeTruthy();
    expect(screen.queryByTestId('lock-chip')).toBeNull();
  });

  it('refuses a new place from the dialog itself when locked', async () => {
    render(
      <PlaceDialog target={{ kind: 'new', lat: 51.46, lng: -0.14 }} onClose={() => {}} locked />,
    );
    fireEvent.submit(screen.getByTestId('place-dialog').querySelector('form')!);
    expect(await db.places.count()).toBe(0);
  });

  it('shows no Unlock chip during a walk (the paywall never shows while recording)', () => {
    render(
      <PlaceDialog
        target={{ kind: 'new', lat: 51.46, lng: -0.14 }}
        onClose={() => {}}
        locked
        upsell={false}
      />,
    );
    expect(screen.queryByTestId('lock-chip')).toBeNull();
    expect(screen.getByText(placeStrings.dialog.locked)).toBeTruthy();
  });
});
