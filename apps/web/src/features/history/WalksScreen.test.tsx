import { SCHEMA_VERSION, type Walk } from '@offlead/core';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../lib/db/schema';
import { strings } from '../../strings';
import { fixtureLoop } from '../summary/fixtures';
import { historyStrings as t } from './historyStrings';
import { WalksScreen } from './WalksScreen';

const walk = (id: string, startedAt: number, extra: Partial<Walk> = {}): Walk => ({
  id,
  startedAt,
  endedAt: startedAt + 41 * 60_000,
  durationSec: 41 * 60,
  movingSec: 41 * 60,
  distanceM: 2900,
  stepsEst: 3800,
  goal: { kind: 'time', minutes: 40 },
  track: [],
  greenShare: 0.5,
  parksPassed: [],
  newParks: [],
  schemaVersion: SCHEMA_VERSION,
  syncState: 'local',
  ...extra,
});

function renderScreen() {
  return render(
    <MemoryRouter initialEntries={['/walks']}>
      <Routes>
        <Route path="/walks" element={<WalksScreen />} />
        <Route path="/walks/:walkId" element={<p>Detail screen</p>} />
        <Route path="/" element={<p>Home screen</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(async () => {
  await Promise.all([db.walks.clear(), db.favourites.clear(), db.loops.clear()]);
});
afterEach(cleanup);

describe('WalksScreen', () => {
  it('shows a loading line, then the empty state with Find a walk', async () => {
    renderScreen();
    expect(screen.getByRole('status').textContent).toBe(t.loading);
    expect(await screen.findByText(strings.walks.emptyTitle)).toBeTruthy();
    screen.getByRole('button', { name: strings.walks.emptyAction }).click();
    expect(await screen.findByText('Home screen')).toBeTruthy();
  });

  it('lists finished walks newest first under month headings, skipping drafts', async () => {
    await db.loops.put(fixtureLoop);
    await db.walks.bulkPut([
      walk('old', new Date(2026, 8, 5, 8).getTime()),
      walk('new', new Date(2026, 9, 27, 8).getTime(), { loopId: fixtureLoop.id }),
      walk('draft', new Date(2026, 9, 28, 8).getTime(), { recording: true }),
    ]);
    renderScreen();
    const rows = await screen.findAllByTestId('walk-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain(fixtureLoop.autoName);
    expect(rows[0]!.textContent).toContain('2.9 km');
    expect(rows[0]!.textContent).toContain('41 min');
    expect(rows[1]!.textContent).toContain(t.freeWalk);
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings[0]).toContain('October 2026');
    expect(headings[1]).toContain('September 2025'.replace('2025', '2026'));
    rows[0]!.click();
    expect(await screen.findByText('Detail screen')).toBeTruthy();
  });

  it('pins favourites above the history', async () => {
    await db.loops.put(fixtureLoop);
    await db.favourites.put({ loopId: fixtureLoop.id, savedAt: 1 });
    await db.walks.put(walk('w1', Date.UTC(2026, 9, 27, 8), { loopId: fixtureLoop.id }));
    renderScreen();
    const fav = await screen.findByTestId('favourite');
    expect(within(fav).getByText(fixtureLoop.autoName!)).toBeTruthy();
    const row = screen.getByTestId('walk-row');
    expect(fav.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(fav.querySelector('a')?.getAttribute('href')).toBe('/walks/w1');
  });

  it('renders only the rows near the viewport for 500 walks', async () => {
    const day = 86_400_000;
    await db.walks.bulkPut(
      Array.from({ length: 500 }, (_, i) => walk(`w${i}`, Date.UTC(2025, 0, 1) + i * day)),
    );
    renderScreen();
    await waitFor(() => expect(screen.queryAllByTestId('walk-row').length).toBeGreaterThan(0));
    const rendered = screen.getAllByTestId('walk-row').length;
    expect(rendered).toBeLessThan(60);
    // The newest walk is first.
    expect(screen.getAllByTestId('walk-row')[0]!.getAttribute('href')).toBe('/walks/w499');
  });
});
