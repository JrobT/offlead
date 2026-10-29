import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OffleadDB } from '../../lib/db/schema';
import { resetSettingsStoreForTests } from '../../lib/settings';
import { parseCustom, readLastGoal, saveLastGoal, validGoal } from './goal';

let db: OffleadDB;
beforeEach(() => {
  resetSettingsStoreForTests();
  db = new OffleadDB(`goal-${crypto.randomUUID()}`);
});
afterEach(async () => {
  db.close();
  await db.delete();
});

describe('last goal', () => {
  it('is none on a first run', async () => {
    expect(await readLastGoal(db)).toBeUndefined();
  });

  it('survives a relaunch (a fresh store over the same database)', async () => {
    await saveLastGoal({ kind: 'time', minutes: 40 }, db);
    resetSettingsStoreForTests();
    expect(await readLastGoal(db)).toEqual({ kind: 'time', minutes: 40 });
    await saveLastGoal({ kind: 'steps', steps: 5000 }, db);
    resetSettingsStoreForTests();
    expect(await readLastGoal(db)).toEqual({ kind: 'steps', steps: 5000 });
  });

  it('is read from the settings store, with no database read, once a save has republished it', async () => {
    await saveLastGoal({ kind: 'steps', steps: 8000 }, db);
    await db.settings.clear(); // the store, not the database, must answer
    expect(await readLastGoal()).toEqual({ kind: 'steps', steps: 8000 });
  });

  it('keeps the rest of the settings row', async () => {
    await saveLastGoal({ kind: 'time', minutes: 20 }, db);
    const row = await db.settings.get('app');
    expect(row?.units).toBe('km');
    expect(row).not.toHaveProperty('installId');
  });

  it('is served from memory straight after a save', async () => {
    await saveLastGoal({ kind: 'time', minutes: 60 }, db);
    expect(await readLastGoal(db)).toEqual({ kind: 'time', minutes: 60 });
  });

  it('ignores a stored goal that makes no sense', async () => {
    await db.settings.put({
      key: 'app',
      metresPerMinute: 72,
      metresPerStep: 0.7,
      units: 'km',
      theme: 'system',
      installId: 'x',
      lastGoal: { kind: 'time', minutes: -3 },
    });
    expect(await readLastGoal(db)).toBeUndefined();
  });
});

describe('custom goals', () => {
  it.each([
    ['time', '25', { kind: 'time', minutes: 25 }],
    ['time', ' 90 ', { kind: 'time', minutes: 90 }],
    ['steps', '6,500', { kind: 'steps', steps: 6500 }],
  ] as const)('%s %j is accepted', (kind, text, goal) => {
    expect(parseCustom(kind, text)).toEqual(goal);
  });

  it.each([
    ['time', ''],
    ['time', '4'],
    ['time', '181'],
    ['time', '12.5'],
    ['time', 'abc'],
    ['steps', '999'],
    ['steps', '30001'],
  ] as const)('%s %j is refused', (kind, text) => {
    expect(parseCustom(kind, text)).toBeNull();
  });

  it('validGoal rejects junk', () => {
    expect(validGoal(null)).toBeUndefined();
    expect(validGoal({ kind: 'time' })).toBeUndefined();
    expect(validGoal({ kind: 'steps', steps: 5000 })).toEqual({ kind: 'steps', steps: 5000 });
  });
});
