// Dexie schema v1 (SPEC §11). Owned by the Orchestrator: changes need a new
// version() block with a migration, and founder approval ("Ask first").
import type { Favourite, Loop, ParkSeen, Settings, Walk } from '@offlead/core';
import { Dexie, type EntityTable } from 'dexie';

export class OffleadDB extends Dexie {
  walks!: EntityTable<Walk, 'id'>;
  loops!: EntityTable<Loop, 'id'>;
  favourites!: EntityTable<Favourite, 'loopId'>;
  parksSeen!: EntityTable<ParkSeen, 'parkId'>;
  settings!: EntityTable<Settings, 'key'>;

  constructor(name = 'offlead') {
    super(name);
    this.version(1).stores({
      walks: '&id, startedAt, loopId',
      loops: '&id, createdAt',
      favourites: '&loopId, savedAt',
      parksSeen: '&parkId, firstSeenAt',
      settings: '&key',
    });
  }
}

export const db = new OffleadDB();
