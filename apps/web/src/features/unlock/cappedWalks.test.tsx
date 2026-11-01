// Capped walks are only hidden, never deleted: with more than FREE_LIMITS.walks walks saved while
// unlocked, a downgrade (a refund Play reports once the 24 h grace has passed) lists 5, every walk
// is still in the database, and unlocking again (Restore purchase) lists them all. Runs the real
// entitlement store and hook against the real history screen and IndexedDB (fake-indexeddb).
import { SCHEMA_VERSION, type Walk } from '@offlead/core';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WalksScreen } from '../history/WalksScreen';
import { db } from '../../lib/db/schema';
import { FREE_LIMITS, type BillingAdapter } from '../../lib/entitlement/types';
import { init, refresh, resetStore, restore, writeCachedAt } from '../../lib/entitlement/store';

// The real hook, not the unlocked one from test-setup.ts.
vi.mock('../../lib/entitlement/useEntitlement', async () =>
  vi.importActual('../../lib/entitlement/useEntitlement'),
);

const DAY = 86_400_000;
const TOTAL = FREE_LIMITS.walks + 3;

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

/** A billing adapter whose answer the test changes: a purchase, then a refund. */
function adapter(): BillingAdapter & { owned: boolean } {
  const a = {
    owned: true,
    queryOwned: () => Promise.resolve(a.owned),
    getPrice: () => Promise.resolve('£4.99'),
    purchase: () => Promise.resolve({ kind: 'success' as const }),
    restore: () => {
      a.owned = true;
      return Promise.resolve({ kind: 'found' as const });
    },
  };
  return a;
}

beforeEach(async () => {
  localStorage.clear();
  resetStore();
  await Promise.all([db.walks.clear(), db.favourites.clear(), db.loops.clear()]);
  await db.walks.bulkPut(
    Array.from({ length: TOTAL }, (_, i) => walk(`w${i}`, 1_000_000 + i * DAY)),
  );
});
afterEach(() => {
  cleanup();
  resetStore();
  vi.useRealTimers();
});

describe('capped walks are hidden, never deleted', () => {
  it('lists 5 after a downgrade, keeps every walk, and lists all again after Restore', async () => {
    const billing = adapter();
    init(billing, localStorage);
    await act(() => refresh(localStorage));

    render(
      <MemoryRouter initialEntries={['/walks']}>
        <Routes>
          <Route path="/walks" element={<WalksScreen />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findAllByTestId('walk-row')).toHaveLength(TOTAL);

    // A refund: Play stops reporting the purchase. Inside the 24 h grace the unlock holds.
    billing.owned = false;
    await act(() => refresh(localStorage));
    expect(screen.getAllByTestId('walk-row')).toHaveLength(TOTAL);

    // Past the grace the app is free: only the newest 5 are listed.
    writeCachedAt(localStorage, Date.now() - 25 * 60 * 60 * 1000);
    await act(() => refresh(localStorage));
    await waitFor(() => expect(screen.getAllByTestId('walk-row')).toHaveLength(FREE_LIMITS.walks));
    expect(screen.getByTestId('lock-chip')).toBeTruthy();

    // Nothing was deleted by the downgrade.
    expect(await db.walks.count()).toBe(TOTAL);

    // Restore purchase: every walk is back.
    await act(async () => {
      expect(await restore(localStorage)).toEqual({ kind: 'found' });
    });
    await waitFor(() => expect(screen.getAllByTestId('walk-row')).toHaveLength(TOTAL));
    expect(screen.queryByTestId('lock-chip')).toBeNull();
    expect(await db.walks.count()).toBe(TOTAL);
  });
});
