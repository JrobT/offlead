import { describe, expect, it } from 'vitest';
import {
  EventSchema,
  isAllowedDim,
  LOOPS_CALLS_PER_REQUEST,
  LoopsRequestSchema,
  MAX_EXCLUDE_SEEDS,
  ParkIdSchema,
  ReportRequestSchema,
} from './api';

describe('ParkIdSchema', () => {
  it('accepts pipeline park ids', () => {
    for (const id of [
      'osm:w123',
      'osm:r45',
      'osm:n6',
      'os:0004B4F5-A1B2-4C3D-9E8F-123456789ABC',
      'os:{ABC-123}',
    ]) {
      expect(ParkIdSchema.safeParse(id).success).toBe(true);
    }
  });

  it('rejects free-form and malformed ids', () => {
    for (const id of [
      'clapham',
      'osm:x1',
      'osm:w',
      'osm:w1234567890123',
      'os:',
      'os:a b',
      'way/123',
    ]) {
      expect(ParkIdSchema.safeParse(id).success).toBe(false);
    }
  });

  it('is enforced on reports', () => {
    const base = { answer: 'yes' };
    expect(ReportRequestSchema.safeParse({ ...base, parkId: 'osm:w1' }).success).toBe(true);
    expect(ReportRequestSchema.safeParse({ ...base, parkId: 'anything' }).success).toBe(false);
  });
});

describe('LoopsRequestSchema cell and excludeSeeds', () => {
  const base = { cell: { x: -14, y: 11444 }, targetMeters: 1440 };

  it('takes a grid square, never a position or an install id', () => {
    expect(LoopsRequestSchema.safeParse(base).success).toBe(true);
    expect(LoopsRequestSchema.safeParse({ ...base, cell: { x: 1.5, y: 2 } }).success).toBe(false);
    const withStart = { targetMeters: 1440, start: { lat: 51.5, lng: -0.1 } };
    expect(LoopsRequestSchema.safeParse(withStart).success).toBe(false);
    const parsed = LoopsRequestSchema.parse({ ...base, installHash: 'a'.repeat(64) });
    expect(parsed).not.toHaveProperty('installHash');
  });

  it('takes up to MAX_EXCLUDE_SEEDS seeds, and the worst case fits the Worker body limit', () => {
    const seeds = (n: number) => Array.from({ length: n }, (_, i) => 9000 + i);
    const ok = { ...base, excludeSeeds: seeds(MAX_EXCLUDE_SEEDS) };
    expect(LoopsRequestSchema.safeParse(ok).success).toBe(true);
    expect(
      LoopsRequestSchema.safeParse({ ...ok, excludeSeeds: seeds(MAX_EXCLUDE_SEEDS + 1) }).success,
    ).toBe(false);
    const full = { ...ok, requestId: '0f8b2c1e-4d3a-4b5c-9e7f-1a2b3c4d5e6f', count: 8 };
    expect(JSON.stringify(full).length).toBeLessThan(2048); // apps/worker/src/index.ts
  });
});

describe('LoopsRequestSchema requestId', () => {
  const base = { cell: { x: -14, y: 11444 }, targetMeters: 1440 };

  it('is optional, and accepts a lower-case UUID', () => {
    expect(LoopsRequestSchema.safeParse(base).success).toBe(true);
    const requestId = '0f8b2c1e-4d3a-4b5c-9e7f-1a2b3c4d5e6f';
    expect(LoopsRequestSchema.safeParse({ ...base, requestId }).success).toBe(true);
  });

  it('rejects anything else: upper case, no dashes, too long, free text', () => {
    for (const requestId of [
      '0F8B2C1E-4D3A-4B5C-9E7F-1A2B3C4D5E6F',
      '0f8b2c1e4d3a4b5c9e7f1a2b3c4d5e6f',
      '0f8b2c1e-4d3a-4b5c-9e7f-1a2b3c4d5e6f0',
      'load-1',
      '',
    ]) {
      expect(LoopsRequestSchema.safeParse({ ...base, requestId }).success).toBe(false);
    }
  });

  it('covers a first call and two top-ups', () => {
    expect(LOOPS_CALLS_PER_REQUEST).toBe(3);
  });
});

describe('event dims', () => {
  it('accepts short bucket labels', () => {
    for (const d of ['40-60min', '2', 'graphic', '<5min', '60+'])
      expect(isAllowedDim(d)).toBe(true);
  });

  it('rejects anything that could carry coordinates or ids', () => {
    for (const d of ['51.4638', '-0.15020', '12345', 'a b', '', 'x'.repeat(33)]) {
      expect(isAllowedDim(d)).toBe(false);
    }
    expect(EventSchema.safeParse({ name: 'app_open', dim: '514638' }).success).toBe(false);
  });
});

describe('LoopsRequestSchema lengthPercent (decision 70)', () => {
  const base = { cell: { x: 1, y: 2 }, targetMeters: 2900 };
  it('accepts 60 to 140 in steps of 5, and leaving it out', () => {
    for (const lengthPercent of [60, 75, 100, 115, 140]) {
      expect(LoopsRequestSchema.safeParse({ ...base, lengthPercent }).success).toBe(true);
    }
    expect(LoopsRequestSchema.safeParse(base).success).toBe(true);
  });
  it('rejects anything else', () => {
    for (const lengthPercent of [55, 145, 82, 99.5, '80']) {
      expect(LoopsRequestSchema.safeParse({ ...base, lengthPercent }).success).toBe(false);
    }
  });
});
