import { SCHEMA_VERSION, type Walk } from '@offlead/core';
import { describe, expect, it } from 'vitest';
import { OffleadDB } from './schema';

describe('OffleadDB', () => {
  it('writes and reads a walk', async () => {
    const db = new OffleadDB('test-walks');
    const walk: Walk = {
      id: '0192c0de-0000-7000-8000-000000000001',
      startedAt: 1,
      endedAt: 2,
      durationSec: 2400,
      movingSec: 2300,
      distanceM: 2900,
      stepsEst: 4100,
      goal: { kind: 'time', minutes: 40 },
      track: [],
      greenShare: 0.78,
      parksPassed: [],
      newParks: [],
      schemaVersion: SCHEMA_VERSION,
      syncState: 'local',
    };
    await db.walks.put(walk);
    expect((await db.walks.get(walk.id))?.distanceM).toBe(2900);
    db.close();
  });
});
