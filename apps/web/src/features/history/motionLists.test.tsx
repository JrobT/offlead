import { SCHEMA_VERSION, type Walk } from '@offlead/core';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../lib/db/schema';
import { Handover } from '../../ui/Handover';
import { RiseItem } from '../../ui/riseIn';
import { forgetDeletedWalk, recentDeletedWalk, rememberDeletedWalk, rowOf } from './deletedWalk';
import { WalksScreen } from './WalksScreen';

// M7 and M9 (DESIGN.md §5): the pieces behind lists and loading-to-content. jsdom has no
// animations, so these check the structure and the state; the frames are in e2e/m789-motion.

const walk = (id: string, startedAt: number): Walk => ({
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
});

beforeEach(async () => {
  forgetDeletedWalk();
  await Promise.all([db.walks.clear(), db.favourites.clear(), db.loops.clear()]);
});
afterEach(cleanup);

describe('Handover', () => {
  it('shows the loading line, then the content; only a real handover animates', () => {
    const { rerender } = render(
      <Handover loading fallback={<p role="status">Loading</p>}>
        <p>Content</p>
      </Handover>,
    );
    expect(screen.getByRole('status').textContent).toBe('Loading');
    expect(screen.queryByText('Content')).toBeNull();
    rerender(
      <Handover loading={false} fallback={<p role="status">Loading</p>}>
        <p>Content</p>
      </Handover>,
    );
    expect(screen.getByText('Content').parentElement?.className).toBe('ol-handover-in');
    // (jsdom plays no exit, so the loading line is gone at once.)
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('does not animate content that was there at the first render', () => {
    render(
      <Handover loading={false} fallback={<p>Loading</p>}>
        <p>Content</p>
      </Handover>,
    );
    expect(screen.getByText('Content').parentElement?.className).toBe('');
  });
});

describe('RiseItem', () => {
  it('rises in with a stagger delay, 40 ms apart, none past the sixth', () => {
    render(
      <ul>
        {[0, 1, 3, 9].map((i) => (
          <RiseItem key={i} index={i} firstBatch data-testid={`r${i}`}>
            x
          </RiseItem>
        ))}
      </ul>,
    );
    expect(screen.getByTestId('r0').className).toContain('ol-rise-in');
    expect(screen.getByTestId('r0').style.getPropertyValue('--ol-delay')).toBe('');
    expect(screen.getByTestId('r1').style.getPropertyValue('--ol-delay')).toBe('40ms');
    expect(screen.getByTestId('r3').style.getPropertyValue('--ol-delay')).toBe('120ms');
    expect(screen.getByTestId('r9').style.getPropertyValue('--ol-delay')).toBe('200ms');
  });

  it('is at rest when it mounts after the first batch', () => {
    render(
      <RiseItem index={2} firstBatch={false} as="div" data-testid="late">
        x
      </RiseItem>,
    );
    expect(screen.getByTestId('late').className).not.toContain('ol-rise-in');
    expect(screen.getByTestId('late').style.getPropertyValue('--ol-delay')).toBe('');
  });
});

describe('the walk just deleted', () => {
  it('keeps only what a row needs, and only for a few seconds', () => {
    const w = { ...walk('w1', 1_000), track: [{ lat: 1, lng: 2, t: 3 }] } as unknown as Walk;
    rememberDeletedWalk(w, 10_000);
    expect(recentDeletedWalk(12_000)).toEqual(rowOf(w));
    expect(Object.keys(recentDeletedWalk(12_000)!).sort()).toEqual([
      'distanceM',
      'durationSec',
      'id',
      'loopId',
      'startedAt',
    ]);
    expect(recentDeletedWalk(16_000)).toBeNull();
    forgetDeletedWalk();
    expect(recentDeletedWalk(12_000)).toBeNull();
  });
});

describe('the Walks list after a delete', () => {
  const renderList = () =>
    render(
      <MemoryRouter initialEntries={['/walks']}>
        <Routes>
          <Route path="/walks" element={<WalksScreen />} />
        </Routes>
      </MemoryRouter>,
    );

  it('draws the deleted walk once more, leaving, and counts only the walks that stay', async () => {
    const stays = walk('stays', new Date(2026, 9, 27, 8).getTime());
    const gone = walk('gone', new Date(2026, 9, 28, 8).getTime());
    await db.walks.put(stays);
    rememberDeletedWalk(gone);
    renderList();
    // The real row is a link; the one being deleted is for looking at, and not a link.
    await waitFor(() => expect(screen.getAllByTestId('walk-row')).toHaveLength(1));
    expect(screen.getByText('1 walk')).toBeTruthy();
    // The ghost's row (two list items: header, real row, ghost = 3) leaves a frame later;
    // jsdom plays no exit, so nothing of it stays.
    expect(within(screen.getByTestId('walk-list')).getAllByRole('listitem')).toHaveLength(3);
    await act(async () => {
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    });
    expect(within(screen.getByTestId('walk-list')).getAllByRole('listitem')).toHaveLength(2);
    expect(recentDeletedWalk()).toBeNull();
  });

  it('shows the list as it is when nothing was deleted', async () => {
    await db.walks.bulkPut([walk('a', new Date(2026, 9, 27, 8).getTime())]);
    renderList();
    expect(await screen.findAllByTestId('walk-row')).toHaveLength(1);
    expect(within(screen.getByTestId('walk-list')).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(screen.getByTestId('walk-row'));
  });
});
