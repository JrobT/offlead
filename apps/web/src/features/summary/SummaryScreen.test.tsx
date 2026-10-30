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
// The card's renderer needs a real canvas: a stand-in that draws nothing.
vi.mock('../share/renderCard', () => ({
  renderCard: async () => ({}),
  renderCardIntro: async () => ({ frame: () => undefined }),
  canvasToBlob: async () => new Blob(['png'], { type: 'image/png' }),
}));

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

const heart = () => screen.findByRole('button', { name: 'Save loop' });

beforeEach(async () => {
  await Promise.all([
    db.walks.clear(),
    db.favourites.clear(),
    db.loops.clear(),
    db.parksSeen.clear(),
  ]);
  await db.loops.put(fixtureLoop);
});
afterEach(cleanup);

describe('SummaryScreen', () => {
  it('leads with the share card of the walk, then its highlights and stats line', async () => {
    await db.walks.put(finished('w1', 2460)); // 41 minutes
    renderAt('w1');
    const card = await screen.findByRole('slider', { name: 'Card preview' });
    const description = document.getElementById(card.getAttribute('aria-describedby') ?? '');
    expect(description?.textContent).toBe(
      'Your route share card: 41 min, 3.4 km, 4,182 steps, 78% green.',
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Walk done' })).toBeTruthy();
    expect(screen.getByTestId('stats-line').textContent).toBe(
      'Passed 2 parks · steps are estimated',
    );
    const list = await screen.findByRole('list', { name: 'Highlights' }, { timeout: 4000 });
    expect([...list.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'First walk',
      '1 new park',
    ]);
    expect(screen.getByRole('button', { name: 'Share to stories' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save image' })).toBeTruthy();
  });

  it('asks "Save anyway?" for a walk under five minutes', async () => {
    await db.walks.put(finished('short', 120));
    renderAt('short');
    fireEvent.click(await heart());
    expect(screen.getByText('Save anyway?')).toBeTruthy();
    expect(await db.favourites.count()).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(screen.queryByText('Save anyway?')).toBeNull());
    expect(await db.favourites.count()).toBe(0);

    fireEvent.click(await heart());
    fireEvent.click(screen.getByRole('button', { name: 'Save anyway' }));
    await waitFor(async () => expect(await db.favourites.count()).toBe(1));
    await waitFor(() =>
      expect(screen.getByTestId('heart').getAttribute('aria-pressed')).toBe('true'),
    );
    expect((await db.favourites.toArray()).map((f) => f.loopId)).toEqual([fixtureLoop.id]);
  });

  it('saves a longer walk straight away, and the heart takes it out again', async () => {
    await db.walks.put(finished('long', 2400));
    renderAt('long');
    fireEvent.click(await heart());
    await waitFor(() =>
      expect(screen.getByTestId('heart').getAttribute('aria-pressed')).toBe('true'),
    );
    expect(screen.queryByText('Save anyway?')).toBeNull();
    expect(await db.favourites.count()).toBe(1);
    expect(await screen.findByText('Saved to favourites.')).toBeTruthy();
    fireEvent.click(await heart());
    await waitFor(() =>
      expect(screen.getByTestId('heart').getAttribute('aria-pressed')).toBe('false'),
    );
    expect(await db.favourites.count()).toBe(0);
    expect(await screen.findByText('Removed from favourites.')).toBeTruthy();
  });

  it('has no heart for a free walk (nothing to save)', async () => {
    await db.walks.put({ ...finished('free', 2400), loopId: undefined });
    renderAt('free');
    await screen.findByRole('slider', { name: 'Card preview' });
    expect(screen.queryByRole('button', { name: 'Save loop' })).toBeNull();
  });

  it('goes home from Close', async () => {
    await db.walks.put(finished('w1', 2400));
    renderAt('w1');
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(screen.getByText('Home screen')).toBeTruthy();
  });

  it('says so when the walk is missing', async () => {
    renderAt('gone');
    expect(await screen.findByRole('heading', { name: "We can't find that walk." })).toBeTruthy();
  });

  it("is the page's main landmark", async () => {
    await db.walks.put(finished('m1', 2460));
    renderAt('m1');
    expect(await screen.findByRole('main')).toBeTruthy();
  });

  it('moves focus to "Save anyway?" and back to the heart', async () => {
    await db.walks.put(finished('short2', 120));
    renderAt('short2');
    fireEvent.click(await heart());
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Save anyway?'));
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('heart')));
  });
});
