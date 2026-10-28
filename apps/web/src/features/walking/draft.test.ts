import type { TrackPoint } from '@offlead/core';
import { describe, expect, it } from 'vitest';
import { elapsedMs, inPause, isOpenPause, mergeFixes, newDraft, pausedMs } from './draft';
import { readWalkingState } from './useWalkingEntry';
import { formatElapsed, spokenElapsed } from './walkingStrings';

const fix = (t: number, extra: Partial<TrackPoint> = {}): TrackPoint => ({
  lat: 51.46,
  lng: -0.14,
  t,
  accuracy: 5,
  ...extra,
});

describe('newDraft', () => {
  it('is a recording draft with no summary yet, tied to its loop', () => {
    const draft = newDraft(5_000, null);
    expect(draft).toMatchObject({
      recording: true,
      endedAt: 0,
      track: [],
      pauses: [],
      syncState: 'local',
      startedAt: 5_000,
    });
    expect(draft.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-/);
    expect(draft.loopId).toBeUndefined();
    expect(draft.startPoint).toBeUndefined();
  });

  it('stores the start point so a resume aims at the same place', () => {
    expect(newDraft(5_000, null, { lat: 51.5, lng: -0.1 }).startPoint).toEqual({
      lat: 51.5,
      lng: -0.1,
    });
  });
});

describe('mergeFixes', () => {
  it('unions by time, keeps the track’s own point on a tie, and sorts', () => {
    const own = fix(2_000, { accuracy: 3 });
    const merged = mergeFixes(
      [fix(1_000), own],
      [fix(3_000), fix(2_000, { accuracy: 90 }), fix(500)],
    );
    expect(merged.track.map((p) => p.t)).toEqual([500, 1_000, 2_000, 3_000]);
    expect(merged.track[2]).toEqual(own);
    expect(merged.added).toBe(2);
    expect(merged.inserted).toBe(true);
  });

  it('is not an insertion when everything new is later', () => {
    const merged = mergeFixes([fix(1_000)], [fix(2_000), fix(3_000)]);
    expect(merged).toMatchObject({ added: 2, inserted: false });
  });

  it('drops invalid journal lines', () => {
    const merged = mergeFixes(
      [],
      [
        fix(1_000),
        { lat: 'x', lng: 0, t: 2_000, accuracy: 1 },
        null,
        fix(NaN),
        fix(3_000, { accuracy: -1 }),
      ],
    );
    expect(merged.track.map((p) => p.t)).toEqual([1_000]);
  });
});

describe('pauses', () => {
  it('counts closed pauses and an open one up to now', () => {
    expect(isOpenPause({ from: 5, to: 5 })).toBe(true);
    const pauses = [
      { from: 1_000, to: 3_000 },
      { from: 10_000, to: 10_000 },
    ];
    expect(pausedMs(pauses, 12_500)).toBe(2_000 + 2_500);
    expect(elapsedMs(0, pauses, 12_500)).toBe(12_500 - 4_500);
    expect(inPause(2_000, pauses)).toBe(true);
    expect(inPause(3_000, pauses)).toBe(false);
    expect(inPause(11_000, pauses)).toBe(true);
  });
});

describe('formatting', () => {
  it('shows minutes and seconds, then hours', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(65_900)).toBe('1:05');
    expect(formatElapsed(3_723_000)).toBe('1:02:03');
    expect(spokenElapsed(3_723_000)).toBe('1 hour 2 minutes 3 seconds');
  });
});

describe('readWalkingState', () => {
  const loop = { id: 'l1', geometry: '_p~iF~ps|U', start: { lat: 51.4, lng: -0.1 } };
  it('accepts the loops screen’s state, with or without a start', () => {
    expect(readWalkingState({ loopId: 'l1', loop })?.loopId).toBe('l1');
    expect(readWalkingState({ loopId: 'l1', loop, start: { lat: 1, lng: 2 } })?.start).toEqual({
      lat: 1,
      lng: 2,
    });
  });
  it('rejects anything else (a relaunch has no state)', () => {
    expect(readWalkingState(null)).toBeNull();
    expect(readWalkingState({})).toBeNull();
    expect(readWalkingState({ loopId: 'l1', loop: { id: 'l1' } })).toBeNull();
  });
});
