import { SCHEMA_VERSION, type Walk } from '@offlead/core';
import { describe, expect, it } from 'vitest';
import { groupByMonth } from './groupByMonth';

const walk = (id: string, y: number, m: number, d: number): Walk => ({
  id,
  startedAt: new Date(y, m, d, 9).getTime(),
  endedAt: new Date(y, m, d, 10).getTime(),
  durationSec: 3600,
  movingSec: 3600,
  distanceM: 3000,
  stepsEst: 4000,
  goal: { kind: 'time', minutes: 60 },
  track: [],
  greenShare: 0,
  parksPassed: [],
  newParks: [],
  schemaVersion: SCHEMA_VERSION,
  syncState: 'local',
});

describe('groupByMonth', () => {
  it('puts a header before each month, keeping the order given', () => {
    const items = groupByMonth([
      walk('a', 2026, 9, 28),
      walk('b', 2026, 9, 2),
      walk('c', 2026, 8, 30),
      walk('d', 2025, 8, 1),
    ]);
    expect(items.map((i) => (i.kind === 'header' ? `${i.label} (${i.count})` : i.key))).toEqual([
      'October 2026 (2)',
      'a',
      'b',
      'September 2026 (1)',
      'c',
      'September 2025 (1)',
      'd',
    ]);
  });

  it('is empty for no walks', () => {
    expect(groupByMonth([])).toEqual([]);
  });
});
