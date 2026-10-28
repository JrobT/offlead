import { SCHEMA_VERSION, type Walk } from '@offlead/core';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../lib/db/schema';
import { SUMMARY_PATH, summaryPath } from '../walking/paths';
import { fixtureLoop } from './fixtures';

vi.mock('canvas-confetti', () => {
  const shoot = Object.assign(() => Promise.resolve(), { reset: () => undefined });
  return { default: Object.assign(() => Promise.resolve(), { create: () => shoot }) };
});

const { SummaryScreen } = await import('./SummaryScreen');

const finished = (id: string, durationSec: number): Walk => ({
  id,
  startedAt: 1,
  endedAt: 1 + durationSec * 1000,
  durationSec,
  movingSec: durationSec,
  distanceM: durationSec * 1.4,
  stepsEst: Math.round(durationSec * 1.7),
  goal: { kind: 'time', minutes: 40 },
  track: [],
  greenShare: 0.78,
  parksPassed: ['a', 'b'],
  newParks: ['b'],
  loopId: fixtureLoop.id,
  schemaVersion: SCHEMA_VERSION,
  syncState: 'local',
});

function renderAt(id: string) {
  return render(
    <MemoryRouter initialEntries={[summaryPath(id)]}>
      <Routes>
        <Route path={SUMMARY_PATH} element={<SummaryScreen />} />
        <Route path="/" element={<p>Home screen</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(async () => {
  await Promise.all([db.walks.clear(), db.favourites.clear(), db.loops.clear()]);
  await db.loops.put(fixtureLoop);
});
afterEach(cleanup);

describe('SummaryScreen', () => {
  it('shows the recorded walk once the count-up has finished', async () => {
    await db.walks.put(finished('w1', 2460)); // 41 minutes
    renderAt('w1');
    await waitFor(() => {
      expect(screen.getByTestId('stat-time').textContent).toBe('41\u00a0min');
      expect(screen.getByTestId('stat-distance').textContent).toBe('3.4\u00a0km');
      expect(screen.getByTestId('stat-steps').textContent).toBe('4,182');
      expect(screen.getByTestId('stat-green').textContent).toBe('78%');
      expect(screen.getByTestId('stat-parks').textContent).toBe('2');
      expect(screen.getByTestId('stat-new-parks').textContent).toBe('1');
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Walk done' })).toBeTruthy();
  });

  it('asks "Save anyway?" for a walk under five minutes', async () => {
    await db.walks.put(finished('short', 120));
    renderAt('short');
    fireEvent.click(await screen.findByRole('button', { name: 'Save loop' }));
    expect(screen.getByText('Save anyway?')).toBeTruthy();
    expect(await db.favourites.count()).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByText('Save anyway?')).toBeNull();
    expect(await db.favourites.count()).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: 'Save loop' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Saved' })).toBeTruthy());
    expect((await db.favourites.toArray()).map((f) => f.loopId)).toEqual([fixtureLoop.id]);
  });

  it('saves a longer walk straight away', async () => {
    await db.walks.put(finished('long', 2400));
    renderAt('long');
    fireEvent.click(await screen.findByRole('button', { name: 'Save loop' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Saved' })).toBeTruthy());
    expect(screen.queryByText('Save anyway?')).toBeNull();
    expect(await db.favourites.count()).toBe(1);
  });

  it('goes home from Done', async () => {
    await db.walks.put(finished('w1', 2400));
    renderAt('w1');
    fireEvent.click(await screen.findByRole('button', { name: 'Done' }));
    expect(screen.getByText('Home screen')).toBeTruthy();
  });

  it('says so when the walk is missing', async () => {
    renderAt('gone');
    expect(await screen.findByRole('heading', { name: "We can't find that walk." })).toBeTruthy();
  });
});
