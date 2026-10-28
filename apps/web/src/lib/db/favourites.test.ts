import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addFavourite, isFavourite, isShortWalk, SHORT_WALK_SEC } from './favourites';
import { OffleadDB } from './schema';

let db: OffleadDB;
let n = 0;
beforeEach(() => {
  db = new OffleadDB(`test-fav-${n++}`);
});
afterEach(async () => {
  db.close();
  await db.delete();
});

describe('favourites', () => {
  it('adds a loop, once', async () => {
    expect(await isFavourite(db, 'loop-1')).toBe(false);
    await addFavourite(db, 'loop-1', 100);
    await addFavourite(db, 'loop-1', 200);
    expect(await isFavourite(db, 'loop-1')).toBe(true);
    expect(await db.favourites.toArray()).toEqual([{ loopId: 'loop-1', savedAt: 100 }]);
  });

  it('treats walks under five minutes as short', () => {
    expect(SHORT_WALK_SEC).toBe(300);
    expect(isShortWalk(299)).toBe(true);
    expect(isShortWalk(300)).toBe(false);
  });
});
