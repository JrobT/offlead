import { periodOf } from '@offlead/core';
import { describe, expect, it } from 'vitest';
import { formatDuration, overviewPaths, parkName, periodLabel } from './statsView';

const pt = (lat: number, lng: number) => ({ lat, lng, t: 0, accuracy: 5 });

describe('formatDuration', () => {
  it('shows minutes, hours and both', () => {
    expect(formatDuration(41 * 60)).toBe('41 min');
    expect(formatDuration(65 * 60)).toBe('1 h 5 min');
    expect(formatDuration(2 * 3600)).toBe('2 h');
    expect(formatDuration(0)).toBe('0 min');
  });
});

describe('periodLabel', () => {
  it('names a week, month and year in London time', () => {
    const t = Date.UTC(2026, 9, 28, 12);
    expect(periodLabel(periodOf(t, 'week'))).toBe('26 Oct – 1 Nov');
    expect(periodLabel(periodOf(t, 'month'))).toBe('October 2026');
    expect(periodLabel(periodOf(t, 'year'))).toBe('2026');
  });
  it('ends a week that crosses the clock change on the right day', () => {
    // Week of Mon 23 Mar 2026 includes the 29 March change.
    expect(periodLabel(periodOf(Date.UTC(2026, 2, 25, 12), 'week'))).toBe('23 Mar – 29 Mar');
  });
});

describe('parkName', () => {
  it('reads a readable id and hides an opaque one', () => {
    expect(parkName('park-eagle-pond')).toBe('Eagle Pond');
    expect(parkName('a1b2c3')).toBe('A park');
  });
});

describe('overviewPaths', () => {
  it('skips walks with no track and fits the rest', () => {
    const paths = overviewPaths([
      { track: [] },
      { track: [pt(51.5, -0.1), pt(51.51, -0.09), pt(51.5, -0.08)] },
    ]);
    expect(paths).toHaveLength(1);
    expect(paths[0]).toMatch(/^M[\d.]+ [\d.]+ L/);
  });
  it('returns nothing when no walk has a track', () => {
    expect(overviewPaths([{ track: [pt(51.5, -0.1)] }])).toEqual([]);
  });
  it('thins long tracks', () => {
    const track = Array.from({ length: 1000 }, (_, i) => pt(51.5 + i * 1e-5, -0.1 + i * 1e-5));
    expect(overviewPaths([{ track }])[0]!.split('L')).toHaveLength(150);
  });
});
