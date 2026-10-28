import type { TrackPoint } from '@offlead/core';
import { Dexie } from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OffleadDB } from '../../lib/db/schema';
import type { WalkJournal } from '../../lib/platform/types';
import { newDraft } from './draft';
import { DRAFT_HINT_KEY, markWalkDeleted, setDraftHint, wasDeleted } from './draftHints';
import { findDrafts, recoverJournals } from './recovery';

let n = 0;
let db: OffleadDB;
beforeEach(() => {
  db = new OffleadDB(`recovery-${n++}`);
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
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
  it('folds a journal into its draft by time and keeps the journal (the recording may still run)', async () => {
    const draft = { ...newDraft(1_000, null), track: [fix(1_000), fix(2_000)] };
    await db.walks.put(draft);
    const { journal, files, order } = fakeJournal({
      [draft.id]: [fix(1_000), fix(2_000), fix(3_000), fix(4_000)],
    });
    const result = await recoverJournals(db, journal);
    expect(result).toEqual({ recovered: 2, cleared: 0 });
    expect((await db.walks.get(draft.id))!.track.map((p) => p.t)).toEqual([
      1_000, 2_000, 3_000, 4_000,
    ]);
    // Clearing an unwatched journal on Android stops its recording; the recorder clears it at the end.
    expect(Object.keys(files)).toEqual([draft.id]);
    expect(order).toEqual([]);
    // Folding again adds nothing.
    expect(await recoverJournals(db, journal)).toEqual({ recovered: 0, cleared: 0 });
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

  it('deletes an orphan journal (no Dexie walk) of only a few fixes', async () => {
    const { journal, files } = fakeJournal({ 'no-such-walk': [fix(1_000)] });
    const result = await recoverJournals(db, journal);
    expect(result).toEqual({ recovered: 0, cleared: 1 });
    expect(files).toEqual({});
    expect(await db.walks.count()).toBe(0);
  });

  it('rebuilds a draft from an orphan journal that holds a walk (storage was evicted) (S5)', async () => {
    const points = Array.from({ length: 30 }, (_, i) => fix(10_000 + i * 1_000));
    // An earlier launch found no draft; the rebuilt one must still be found.
    setDraftHint(null);
    const { journal, files } = fakeJournal({ 'lost-walk': points });
    const result = await recoverJournals(db, journal);
    expect(result).toEqual({ recovered: 30, cleared: 0 });
    // The journal stays: it may still be recording, and the prompt decides.
    expect(files['lost-walk']).toHaveLength(30);
    const rebuilt = (await db.walks.get('lost-walk'))!;
    expect(rebuilt).toMatchObject({ id: 'lost-walk', recording: true, startedAt: 10_000 });
    expect(rebuilt.track).toHaveLength(30);
    expect((await findDrafts(db)).map((w) => w.id)).toEqual(['lost-walk']);
  });

  it('deletes the journal of a walk that was deleted on purpose, however long (S5)', async () => {
    const points = Array.from({ length: 30 }, (_, i) => fix(10_000 + i * 1_000));
    markWalkDeleted('gone');
    const { journal, files } = fakeJournal({ gone: points });
    expect(await recoverJournals(db, journal)).toEqual({ recovered: 0, cleared: 1 });
    expect(files).toEqual({});
    expect(await db.walks.count()).toBe(0);
    // The tombstone has done its job.
    expect(wasDeleted('gone')).toBe(false);
  });

  it('folds inside a transaction, so a recorder save racing it keeps its pauses (S4)', async () => {
    const draft = { ...newDraft(1_000, null), track: [fix(1_000), fix(2_000)] };
    await db.walks.put(draft);
    const paused = { ...draft, pauses: [{ from: 2_500, to: 2_500 }] };
    const realGet = db.walks.get.bind(db.walks);
    let raced = false;
    vi.spyOn(db.walks, 'get').mockImplementation(((key: string) =>
      realGet(key).then((walk) => {
        if (!raced) {
          raced = true;
          // The recorder's last save (Pause, then Back) lands after recovery read the walk.
          void Dexie.ignoreTransaction(() => db.walks.put(paused));
        }
        return walk;
      })) as typeof db.walks.get);
    await recoverJournals(
      db,
      fakeJournal({ [draft.id]: [fix(1_000), fix(2_000), fix(3_000)] }).journal,
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    const stored = (await realGet(draft.id))!;
    expect(stored.pauses).toEqual([{ from: 2_500, to: 2_500 }]);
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

  it('reads the hinted draft without scanning every walk (S11)', async () => {
    const a = newDraft(1_000, null);
    await db.walks.bulkPut([a, { ...newDraft(500, null), recording: undefined }]);
    setDraftHint(a.id);
    const scan = vi.spyOn(db.walks, 'orderBy');
    expect((await findDrafts(db)).map((w) => w.id)).toEqual([a.id]);
    expect(scan).not.toHaveBeenCalled();
  });

  it('scans once when there is no hint, then remembers there is no draft (S11)', async () => {
    const done = { ...newDraft(3_000, null), endedAt: 5_000 };
    delete done.recording;
    await db.walks.put(done);
    const scan = vi.spyOn(db.walks, 'orderBy');
    expect(await findDrafts(db)).toEqual([]);
    expect(await findDrafts(db)).toEqual([]);
    expect(scan).toHaveBeenCalledOnce();
    expect(localStorage.getItem(DRAFT_HINT_KEY)).toBe('none');
  });

  it('scans again when the hinted walk is no longer a draft (S11)', async () => {
    const a = newDraft(1_000, null);
    const done = { ...newDraft(3_000, null), endedAt: 5_000 };
    delete done.recording;
    await db.walks.bulkPut([a, done]);
    setDraftHint(done.id);
    expect((await findDrafts(db)).map((w) => w.id)).toEqual([a.id]);
    expect(localStorage.getItem(DRAFT_HINT_KEY)).toBe(a.id);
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
