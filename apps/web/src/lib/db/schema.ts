// Dexie schema (SPEC §11). Owned by the Orchestrator: changes need a new
// version() block with a migration, and founder approval ("Ask first").
//
// Version 2 (decision 58, walking review S10 and S11):
// - `walks.recording` is indexed, so drafts are found without reading every walk. IndexedDB
//   cannot index a boolean, so a draft's `recording` is stored as 1 (an indexable key) and
//   read back as `true` (the middleware and reading hook below); finished walks have no
//   `recording`, so the index holds drafts only.
// - `walkChunks` holds a draft's fixes as small append-only rows, so a save writes only the
//   fixes since the last one instead of the whole track. `lib/db/walks.ts` reads a draft's
//   track back whole; finishing a walk compacts it into `walks.track` and drops its chunks,
//   so a finished walk is one row, as before.
// - The upgrade turns each existing draft's `recording: true` into 1 and moves its track into
//   one chunk. Finished walks are untouched.
//
// Version 3 (T36, "My places", owner-approved): one new table, `places`, the walker's private
// pins (`&id, createdAt`). Additive only: no existing table, index or row changes, so there is
// no upgrade function; an existing database opens with its walks, loops and settings as they
// were and an empty `places`. "Delete all data" clears every table in `db.tables`, so it clears
// this one too.
import type { Favourite, Loop, ParkSeen, Place, Settings, TrackPoint, Walk } from '@offlead/core';
import { Dexie, type DBCoreMutateRequest, type EntityTable } from 'dexie';

/** Fixes appended to a draft in one save. `seq` orders them; reads merge by `t` anyway. */
export interface WalkChunk {
  seq?: number;
  walkId: string;
  fixes: TrackPoint[];
}

/** How a draft's `recording: true` is stored, so the `recording` index can hold it. */
export const RECORDING_KEY = 1;

const storedWalk = (value: unknown): unknown => {
  const walk = value as { recording?: unknown } | null;
  return walk && walk.recording === true ? { ...walk, recording: RECORDING_KEY } : value;
};

export class OffleadDB extends Dexie {
  walks!: EntityTable<Walk, 'id'>;
  walkChunks!: EntityTable<WalkChunk, 'seq'>;
  loops!: EntityTable<Loop, 'id'>;
  favourites!: EntityTable<Favourite, 'loopId'>;
  parksSeen!: EntityTable<ParkSeen, 'parkId'>;
  settings!: EntityTable<Settings, 'key'>;
  places!: EntityTable<Place, 'id'>;

  constructor(name = 'offlead') {
    super(name);
    this.version(1).stores({
      walks: '&id, startedAt, loopId',
      loops: '&id, createdAt',
      favourites: '&loopId, savedAt',
      parksSeen: '&parkId, firstSeenAt',
      settings: '&key',
    });
    this.version(2)
      .stores({
        walks: '&id, startedAt, loopId, recording',
        walkChunks: '++seq, walkId',
      })
      .upgrade(async (tx) => {
        const walks = tx.table<Walk, string>('walks');
        const chunks = tx.table<WalkChunk, number>('walkChunks');
        // Once per install, so reading every walk here is fine.
        const drafts = await walks.filter((walk) => walk.recording === true).toArray();
        for (const draft of drafts) {
          if (draft.track.length) await chunks.add({ walkId: draft.id, fixes: draft.track });
          await walks.put({ ...draft, track: [] });
        }
      });
    // Additive: a new table and nothing else, so no existing row is touched.
    this.version(3).stores({ places: '&id, createdAt' });
    // Writes: `recording: true` goes down as 1. Reads: 1 comes back as `true`.
    this.use({
      stack: 'dbcore',
      name: 'walks-recording-key',
      create: (down) => ({
        ...down,
        table: (tableName) => {
          const table = down.table(tableName);
          if (tableName !== 'walks') return table;
          return {
            ...table,
            mutate: (req: DBCoreMutateRequest) =>
              req.type === 'add' || req.type === 'put'
                ? table.mutate({ ...req, values: req.values.map(storedWalk) })
                : table.mutate(req),
          };
        },
      }),
    });
    this.walks.hook('reading', (walk) =>
      (walk as { recording?: unknown } | undefined)?.recording === RECORDING_KEY
        ? { ...walk, recording: true }
        : walk,
    );
  }
}

export const db = new OffleadDB();
