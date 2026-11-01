// The free tier on the share card and the summary heart: layouts 2 and 3, the photo, the 4th
// favourite, and loop options remembered from before.
import { SCHEMA_VERSION, type Walk } from '@offlead/core';
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../lib/db/schema';
import { londonWalk } from '../share/fixtures/londonWalk';
import { fixtureLoop } from '../summary/fixtures';
import { SUMMARY_PATH, summaryPath } from '../walking/paths';
import { closePaywall, usePaywall } from './paywallStore';

vi.mock(
  '../../lib/entitlement/useEntitlement',
  async () => (await import('./freeTierMock')).freeEntitlementModule,
);
vi.mock('canvas-confetti', () => {
  const shoot = Object.assign(() => Promise.resolve(), { reset: () => undefined });
  return { default: Object.assign(() => Promise.resolve(), { create: () => shoot }) };
});
vi.mock('../share/renderCard', () => ({
  renderCard: async () => ({}),
  renderCardIntro: async () => ({ frame: () => undefined }),
  canvasToBlob: async () => new Blob(['png'], { type: 'image/png' }),
}));

const { ShareComposer } = await import('../share/ShareComposer');
const { SummaryScreen } = await import('../summary/SummaryScreen');

const paywall = () => renderHook(() => usePaywall()).result;
const chip = (name: string) =>
  screen.getByRole('button', { name: `${name}, locked. Opens Offlead Unlock.` });
const slider = () => screen.getByRole('slider', { name: 'Card preview' });
const shareSheet = vi.fn<(...a: unknown[]) => Promise<void>>();
const share = { shareSheet, shareFile: vi.fn() } as never;

beforeEach(() => {
  closePaywall();
  shareSheet.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  closePaywall();
});

describe('free tier: share card', () => {
  it('layout 1 is free: no layout chip, Share goes to the share sheet', async () => {
    render(<ShareComposer data={londonWalk} share={share} />);
    await waitFor(() => expect(slider().getAttribute('data-drawing')).toBe('false'));
    expect(screen.getAllByTestId('lock-chip')).toHaveLength(1); // the photo, not the layouts
    fireEvent.click(screen.getByRole('button', { name: 'Share to stories' }));
    await waitFor(() => expect(shareSheet).toHaveBeenCalled());
    expect(paywall().current.open).toBe(false);
  });

  it.each(['Stats layout', 'Teemo layout'])(
    '%s is locked: a chip shows, and Share and Save open the paywall instead of sharing',
    async (dot) => {
      render(<ShareComposer data={londonWalk} share={share} />);
      await waitFor(() => expect(slider().getAttribute('data-drawing')).toBe('false'));
      fireEvent.click(screen.getByRole('button', { name: dot }));
      const state = paywall();
      // Locked controls say so in their name, so a screen reader hears it before the tap.
      expect(screen.queryByRole('button', { name: 'Share to stories' })).toBeNull();
      fireEvent.click(chip('Share to stories'));
      expect(state.current.feature).toBe('share-layouts');
      closePaywall();
      fireEvent.click(
        screen.getByRole('button', { name: /^Save.*, locked\. Opens Offlead Unlock\.$/ }),
      );
      expect(state.current.feature).toBe('share-layouts');
      expect(shareSheet).not.toHaveBeenCalled();
      expect(screen.getAllByRole('button', { name: /Share cards, locked/ }).length).toBeGreaterThan(
        1,
      );
    },
  );

  it('the photo is locked on every layout, layout 1 included', async () => {
    render(<ShareComposer data={londonWalk} share={share} />);
    await waitFor(() => expect(slider().getAttribute('data-drawing')).toBe('false'));
    const input = screen.getByTestId('photo-input') as HTMLInputElement;
    const click = vi.spyOn(input, 'click');
    const state = paywall();
    expect(screen.queryByRole('button', { name: 'Add a photo' })).toBeNull();
    fireEvent.click(chip('Add a photo'));
    expect(state.current.feature).toBe('share-layouts');
    expect(click).not.toHaveBeenCalled();
    expect(chip('Share cards')).toBeTruthy();
  });
});

describe('free tier: the 4th favourite', () => {
  const finished = (id: string): Walk => ({
    id,
    startedAt: 1,
    endedAt: 1 + 2460_000,
    durationSec: 2460,
    movingSec: 2460,
    distanceM: 3400,
    stepsEst: 4182,
    goal: { kind: 'time', minutes: 40 },
    track: [],
    greenShare: 0.78,
    parksPassed: [],
    newParks: [],
    loopId: fixtureLoop.id,
    schemaVersion: SCHEMA_VERSION,
    syncState: 'local',
  });
  const open = async (favourites: number) => {
    await Promise.all([db.walks.clear(), db.favourites.clear(), db.loops.clear()]);
    await db.loops.put(fixtureLoop);
    await db.walks.put(finished('w1'));
    await db.favourites.bulkPut(
      Array.from({ length: favourites }, (_, i) => ({ loopId: `other-${i}`, savedAt: i })),
    );
    render(
      <MemoryRouter initialEntries={[summaryPath('w1')]}>
        <Routes>
          <Route path={SUMMARY_PATH} element={<SummaryScreen />} />
        </Routes>
      </MemoryRouter>,
    );
    return screen.findByRole('button', { name: 'Save loop' });
  };

  it('saves the 3rd favourite', async () => {
    fireEvent.click(await open(2));
    await waitFor(async () => expect(await db.favourites.count()).toBe(3));
    expect(paywall().current.open).toBe(false);
  });

  it('opens the paywall for the 4th, and saves nothing', async () => {
    const heart = await open(3);
    const state = paywall();
    fireEvent.click(heart);
    await waitFor(() => expect(state.current.feature).toBe('places'));
    expect(await db.favourites.count()).toBe(3);
  });
});
