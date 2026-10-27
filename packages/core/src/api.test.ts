import { describe, expect, it } from 'vitest';
import { EventSchema, isAllowedDim, ParkIdSchema, ReportRequestSchema } from './api';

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
    const base = { answer: 'yes', installHash: 'a'.repeat(64) };
    expect(ReportRequestSchema.safeParse({ ...base, parkId: 'osm:w1' }).success).toBe(true);
    expect(ReportRequestSchema.safeParse({ ...base, parkId: 'anything' }).success).toBe(false);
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
