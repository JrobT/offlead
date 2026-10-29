import { act, cleanup, renderHook } from '@testing-library/react';
import type { Line, Position } from '@offlead/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWayHome } from './useWayHome';

// A small loop on Clapham Common, London (a fixture, never anyone's real route): about 1.3 km
// round, its start at the south-west corner.
const SW: Position = [-0.1502, 51.4588];
const LOOP: Line = [SW, [-0.1452, 51.4588], [-0.1452, 51.4618], [-0.1502, 51.4618], SW];
/** On the loop's southern edge, about 100 m east of its start. */
const HERE: Position = [-0.1488, 51.4588];

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('useWayHome', () => {
  it('starts idle', () => {
    expect(renderHook(() => useWayHome()).result.current.wayHome).toEqual({ status: 'idle' });
  });

  it('finds the way at once, on the phone, with no request', () => {
    const { result } = renderHook(() => useWayHome());
    act(() =>
      result.current.find({ position: HERE, start: { lat: SW[1], lng: SW[0] }, loop: LOOP }),
    );
    const way = result.current.wayHome;
    expect(way.status).toBe('active');
    if (way.status !== 'active') return;
    expect(way.coordinates[0]).toEqual(HERE);
    expect(way.coordinates.at(-1)).toEqual(SW);
    // Back the short way (about 100 m), not 1.2 km round.
    expect(way.distanceMeters).toBeGreaterThan(80);
    expect(way.distanceMeters).toBeLessThan(200);
    expect(way.durationSeconds).toBeGreaterThan(0);
    expect(way.straightMeters).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses the walker’s pace for the time', () => {
    const { result } = renderHook(() => useWayHome());
    const input = { position: HERE, start: SW, loop: LOOP };
    act(() => result.current.find(input, { metresPerMinute: 72 }));
    const slow = result.current.wayHome;
    act(() => result.current.find(input, { metresPerMinute: 144 }));
    const fast = result.current.wayHome;
    if (slow.status !== 'active' || fast.status !== 'active') throw new Error('not found');
    expect(fast.durationSeconds).toBeCloseTo(slow.durationSeconds / 2, -1);
  });

  it('reports a long straight leg when far from the loop', () => {
    const { result } = renderHook(() => useWayHome());
    // About 330 m south of the loop.
    act(() => result.current.find({ position: [-0.148, 51.4558], start: SW, loop: LOOP }));
    const way = result.current.wayHome;
    if (way.status !== 'active') throw new Error('not found');
    expect(way.straightMeters).toBeGreaterThan(300);
  });

  it('reset returns to idle', () => {
    const { result } = renderHook(() => useWayHome());
    act(() => result.current.find({ position: HERE, start: SW, loop: LOOP }));
    expect(result.current.wayHome.status).toBe('active');
    act(() => result.current.reset());
    expect(result.current.wayHome).toEqual({ status: 'idle' });
  });
});
