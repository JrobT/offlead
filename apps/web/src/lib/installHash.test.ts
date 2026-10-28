import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { LoopsRequestSchema } from '@offlead/core';
import { installHash, installWeek } from './installHash';

const ID = '3b0c6f0e-2f7a-4c1d-8e9b-5a6d7c8e9f01';
const MONDAY = Date.UTC(2026, 9, 26); // Monday 26 October 2026, 00:00 UTC
const DAY = 86_400_000;

describe('installWeek', () => {
  it('changes on Monday 00:00 UTC and holds for the whole week', () => {
    const week = installWeek(MONDAY);
    expect(installWeek(MONDAY - 1)).toBe(week - 1);
    expect(installWeek(MONDAY + 6 * DAY + DAY - 1)).toBe(week);
    expect(installWeek(MONDAY + 7 * DAY)).toBe(week + 1);
  });
});

describe('installHash', () => {
  it('is 64 lower-case hex characters, accepted by the /loops schema', async () => {
    const hash = await installHash(ID, MONDAY);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    const body = { start: { lat: 51.5, lng: -0.1 }, targetMeters: 1440, installHash: hash };
    expect(LoopsRequestSchema.safeParse(body).success).toBe(true);
  });

  it('is SHA-256 of the versioned week salt and the install id', async () => {
    const expected = createHash('sha256')
      .update(`offlead-install-v1:${installWeek(MONDAY)}:${ID}`)
      .digest('hex');
    expect(await installHash(ID, MONDAY)).toBe(expected);
  });

  it('never contains the raw install id, and differs per install', async () => {
    const hash = await installHash(ID, MONDAY);
    expect(hash).not.toContain(ID.replace(/-/g, '').slice(0, 8));
    expect(await installHash('another-install', MONDAY)).not.toBe(hash);
  });

  it('is stable within a week and changes the next week', async () => {
    const hash = await installHash(ID, MONDAY);
    expect(await installHash(ID, MONDAY + 3 * DAY)).toBe(hash);
    expect(await installHash(ID, MONDAY + 7 * DAY)).not.toBe(hash);
  });
});
