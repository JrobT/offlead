import type { TrackPoint } from '@offlead/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OffleadDB } from '../../lib/db/schema';
import type { WalkJournal } from '../../lib/platform/types';
import { newDraft } from './draft';
import { findDrafts, recoverJournals } from './recovery';

let n = 0;
let db: OffleadDB;
beforeEach(() => {
  db = new OffleadDB(`recovery-${n++}`);
});

const fix = (t: number): TrackPoint => ({ lat: 51.46 + t / 1e6, lng: -0.14, t, accuracy: 5 });

function fakeJournal(files: Record<string, TrackPoint[]>) {
  const order: string[] = [];
  const journal: WalkJournal = {
    list: async () => Object.keys(files),
    read: async (id) => files[id] ?? [],
    clear: async (id) => {
      order.push(`clear ${id}`);
      delete files[id];
    },
  };
  return { journal, files, order };
}

describe('recoverJournals', () => {
  it('folds a journal into its draft by time and clears it after the commit', async () => {
    const draft = { ...newDraft(1_000, null), track: [fix(1_000), fix(2_000)] };
    await db.walks.put(draft);
    const { journal, files, order } = fakeJournal({
      [draft.id]: [fix(1_000), fix(2_000), fix(3_000), fix(4_000)],
    });
    // The journal may only be cleared once the draft in Dexie holds every fix.
    const clear = journal.clear.bind(journal);
    journal.clear = async (id) => {
      expect((await db.walks.get(id))!.track).toHaveLength(4);
      return clear(id);
    };
    const result = await recoverJournals(db, journal);
    expect(result).toEqual({ recovered: 2, cleared: 0 });
    expect((await db.walks.get(draft.id))!.track.map((p) => p.t)).toEqual([
      1_000, 2_000, 3_000, 4_000,
    ]);
    expect(files).toEqual({});
    expect(order).toEqual([`clear ${draft.id}`]);
  });

  it('is idempotent: folding the same journal twice adds nothing', async () => {
    const draft = { ...newDraft(1_000, null), track: [fix(1_000)] };
    await db.walks.put(draft);
    const points = [fix(1_000), fix(2_000)];
    expect((await recoverJournals(db, fakeJournal({ [draft.id]: points }).journal)).recovered).toBe(
      1,
    );
    expect((await recoverJournals(db, fakeJournal({ [draft.id]: points }).journal)).recovered).toBe(
      0,
    );
    expect((await db.walks.get(draft.id))!.track).toHaveLength(2);
  });

  it('deletes an orphan journal (no Dexie walk) and leaves nothing behind', async () => {
    const { journal, files } = fakeJournal({ 'no-such-walk': [fix(1_000)] });
    const result = await recoverJournals(db, journal);
    expect(result).toEqual({ recovered: 0, cleared: 1 });
    expect(files).toEqual({});
    expect(await db.walks.count()).toBe(0);
  });

  it('clears the leftover journal of a walk that was already finished, without touching it', async () => {
    const done = { ...newDraft(1_000, null), track: [fix(1_000)], endedAt: 9_000 };
    delete done.recording;
    await db.walks.put(done);
    const { journal, files } = fakeJournal({ [done.id]: [fix(1_000), fix(2_000)] });
    expect(await recoverJournals(db, journal)).toEqual({ recovered: 0, cleared: 1 });
    expect(files).toEqual({});
    expect((await db.walks.get(done.id))!.track).toHaveLength(1);
  });

  it('keeps fixes taken during a pause out of the draft', async () => {
    const draft = {
      ...newDraft(1_000, null),
      track: [fix(1_000)],
      pauses: [{ from: 2_000, to: 4_000 }],
    };
    await db.walks.put(draft);
    await recoverJournals(
      db,
      fakeJournal({ [draft.id]: [fix(1_000), fix(3_000), fix(5_000)] }).journal,
    );
    expect((await db.walks.get(draft.id))!.track.map((p) => p.t)).toEqual([1_000, 5_000]);
  });

  it('leaves a journal in place when its Dexie write fails', async () => {
    const draft = { ...newDraft(1_000, null), track: [fix(1_000)] };
    await db.walks.put(draft);
    const { journal, files } = fakeJournal({ [draft.id]: [fix(1_000), fix(2_000)] });
    vi.spyOn(db.walks, 'put').mockRejectedValue(new Error('quota'));
    const result = await recoverJournals(db, journal);
    expect(result.recovered).toBe(0);
    expect(files[draft.id]).toHaveLength(2);
  });

  it('skips walks a live recorder owns', async () => {
    const draft = newDraft(1_000, null);
    await db.walks.put(draft);
    const { journal, files } = fakeJournal({ [draft.id]: [fix(1_000)] });
    await recoverJournals(db, journal, new Set([draft.id]));
    expect(files[draft.id]).toHaveLength(1);
  });

  it('finds drafts newest first, and only drafts', async () => {
    const a = newDraft(1_000, null);
    const b = newDraft(2_000, null);
    const done = { ...newDraft(3_000, null), endedAt: 5_000 };
    delete done.recording;
    await db.walks.bulkPut([a, b, done]);
    expect((await findDrafts(db)).map((w) => w.id)).toEqual([b.id, a.id]);
  });
});
