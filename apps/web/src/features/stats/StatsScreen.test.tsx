import { SCHEMA_VERSION, type Walk } from '@offlead/core';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../lib/db/schema';
import { resetSettingsStoreForTests, updateSettings } from '../../lib/settings';
import { Dashboard, LockedStats, StatsScreen } from './StatsScreen';

// Wed 28 Oct 2026, 12:00 UTC (GMT).
const NOW = Date.UTC(2026, 9, 28, 12);
const DAY = 86_400_000;

function walk(id: string, startedAt: number, extra: Partial<Walk> = {}): Walk {
  return {
    id,
    startedAt,
    endedAt: startedAt + 2400_000,
    durationSec: 2400,
    movingSec: 2300,
    distanceM: 3000,
    stepsEst: 4000,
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
    ...extra,
  };
}

/** Text with no-break spaces turned into plain ones. */
const text = (el: HTMLElement) => (el.textContent ?? '').replace(/\u00a0/g, ' ');

const walks = [
  walk('a', NOW, { parksPassed: ['park-eagle-pond', 'park-cedars'], newParks: ['park-cedars'] }),
  walk('b', NOW - DAY, { parksPassed: ['park-eagle-pond'], newParks: ['park-eagle-pond'] }),
  walk('c', NOW - 40 * DAY, { distanceM: 1000, stepsEst: 1000, durationSec: 600 }),
];

beforeEach(async () => {
  await Promise.all([db.walks.clear(), db.settings.clear()]);
  resetSettingsStoreForTests();
});
afterEach(cleanup);

const renderDashboard = () => render(<Dashboard walks={walks} now={NOW} />);

describe('StatsScreen', () => {
  it('shows a loading note, then the empty state with no walks', async () => {
    render(
      <MemoryRouter>
        <StatsScreen />
      </MemoryRouter>,
    );
    expect(text(screen.getByRole('status'))).toContain('Counting up');
    expect(await screen.findByText('Your stats start with your first walk.')).toBeTruthy();
    expect(screen.queryByTestId('stat-walks')).toBeNull();
  });

  it('skips drafts and shows the dashboard once there is a walk', async () => {
    await db.walks.bulkPut([walk('a', Date.now()), walk('draft', Date.now(), { recording: true })]);
    render(
      <MemoryRouter>
        <StatsScreen />
      </MemoryRouter>,
    );
    await waitFor(() => expect(text(screen.getByTestId('stat-walks'))).toBe('1'));
  });
});

describe('Dashboard', () => {
  it('totals the current week, with averages', () => {
    renderDashboard();
    expect(text(screen.getByTestId('period-label'))).toContain('26 Oct – 1 Nov');
    expect(text(screen.getByTestId('stat-walks'))).toContain('2');
    expect(text(screen.getByTestId('stat-steps'))).toContain('8,000');
    expect(text(screen.getByTestId('stat-distance'))).toContain('6.0 km');
    expect(text(screen.getByTestId('stat-time'))).toContain('1 h 20 min');
    expect(text(screen.getByTestId('stat-avg-distance'))).toContain('3.0 km');
  });

  it('follows the units setting', async () => {
    await act(async () => {
      await updateSettings({ units: 'mi' }, db);
    });
    renderDashboard();
    expect(text(screen.getByTestId('stat-distance'))).toContain('3.7 mi');
  });

  it('switches period and steps back and forward', () => {
    renderDashboard();
    fireEvent.click(screen.getByRole('radio', { name: 'Month' }));
    expect(text(screen.getByTestId('period-label'))).toContain('October 2026');
    expect(text(screen.getByTestId('stat-walks'))).toContain('2');
    fireEvent.click(screen.getByRole('radio', { name: 'Year' }));
    expect(text(screen.getByTestId('stat-walks'))).toContain('3');
    fireEvent.click(screen.getByRole('radio', { name: 'Week' }));
    expect(screen.getByRole('button', { name: 'Next period' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Previous period' }));
    expect(text(screen.getByTestId('stat-walks'))).toContain('0');
    expect(screen.getByText('No walks in this period.')).toBeTruthy();
    expect(screen.queryByTestId('stat-avg-steps')).toBeNull();
    expect(screen.getByRole('button', { name: 'Next period' }).hasAttribute('disabled')).toBe(
      false,
    );
  });

  it('says the streak neutrally', () => {
    renderDashboard();
    expect(text(screen.getByTestId('streak'))).toMatch(/^2 days in a row$/);
    expect(screen.queryByText(/lose|lost|break|keep it up/i)).toBeNull();
  });

  it('lists favourite spots and new parks, and draws the map', () => {
    renderDashboard();
    const favs = within(screen.getByTestId('favourites')).getAllByRole('listitem');
    expect(text(favs[0]!)).toContain('Eagle Pond');
    expect(text(favs[0]!)).toContain('2 walks');
    expect(text(favs[1]!)).toContain('1 walk');
    expect(text(screen.getByTestId('new-parks-count'))).toContain('2 parks discovered');
    expect(within(screen.getByTestId('new-parks')).getAllByRole('listitem')[0]!.textContent).toBe(
      'Cedars',
    );
    expect(screen.getByRole('img', { name: 'A map of 3 recorded walks' })).toBeTruthy();
  });
});

describe('LockedStats (the free Stats tab)', () => {
  it("shows this week's own totals and one card for the rest", () => {
    render(<LockedStats walks={walks} now={NOW} />);
    expect(text(screen.getByTestId('free-stat-walks'))).toBe('2');
    expect(text(screen.getByTestId('free-stat-distance'))).toBe('6.0 km');
    expect(screen.getByTestId('stats-locked-card')).toBeTruthy();
    expect(screen.queryByTestId('period-label')).toBeNull();
  });
});
