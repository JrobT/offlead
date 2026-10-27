import { DEFAULT_PACE } from '@offlead/core';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OffleadDB } from './db/schema';
import {
  THEME_STORAGE_KEY,
  applyTheme,
  initSettings,
  loadSettings,
  readStoredTheme,
  requestPersistentStorageOnce,
  resetSettingsStoreForTests,
  setTheme,
  updateSettings,
} from './settings';

let n = 0;
let db: OffleadDB;

beforeEach(() => {
  db = new OffleadDB(`test-settings-${n++}`);
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  resetSettingsStoreForTests();
});

afterEach(async () => {
  db.close();
  vi.unstubAllGlobals();
});

describe('loadSettings', () => {
  it('creates defaults on first run', async () => {
    const { settings, created } = await loadSettings(db);
    expect(created).toBe(true);
    expect(settings).toMatchObject({
      key: 'app',
      units: 'km',
      theme: 'system',
      metresPerMinute: DEFAULT_PACE.metresPerMinute,
      metresPerStep: DEFAULT_PACE.metresPerStep,
    });
    expect(settings.installId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-/);
    expect(await db.settings.get('app')).toEqual(settings);
  });

  it('keeps the same installId on every later run', async () => {
    const first = await loadSettings(db);
    const second = await loadSettings(db);
    expect(second.created).toBe(false);
    expect(second.settings.installId).toBe(first.settings.installId);
  });

  it('creates only one row when two callers start together', async () => {
    const [a, b] = await Promise.all([loadSettings(db), loadSettings(db)]);
    expect(a.settings.installId).toBe(b.settings.installId);
    expect(await db.settings.count()).toBe(1);
    expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
  });

  it('repairs a row with an invalid theme without losing the installId', async () => {
    await db.settings.put({
      key: 'app',
      installId: 'keep-me',
      theme: 'purple' as never,
      units: 'mi',
      metresPerMinute: 80,
      metresPerStep: 0.8,
    });
    const { settings } = await loadSettings(db);
    expect(settings).toMatchObject({ installId: 'keep-me', theme: 'system', units: 'mi' });
    expect(settings.metresPerMinute).toBe(80);
  });
});

describe('updateSettings', () => {
  it('persists a change and keeps the installId', async () => {
    const { settings } = await loadSettings(db);
    await updateSettings({ theme: 'dark', units: 'mi' }, db);
    const stored = await db.settings.get('app');
    expect(stored).toMatchObject({ theme: 'dark', units: 'mi', installId: settings.installId });
  });
});

describe('theme', () => {
  it('sets and clears data-theme and mirrors the choice for first paint', () => {
    applyTheme('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(readStoredTheme()).toBe('dark');

    applyTheme('system');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(readStoredTheme()).toBe('system');
  });

  it('ignores a garbage mirror value', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'neon');
    expect(readStoredTheme()).toBe('system');
  });

  it('survives storage that throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    } as unknown as Storage;
    expect(() => applyTheme('light', document.documentElement, broken)).not.toThrow();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(readStoredTheme(broken)).toBe('system');
  });

  it('persists an override across a restart (a new store reading the same database)', async () => {
    await initSettings(db);
    await setTheme('dark', db);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    // A reload loses the page and localStorage may be cleared; Dexie remembers.
    document.documentElement.removeAttribute('data-theme');
    localStorage.clear();
    resetSettingsStoreForTests();
    const settings = await initSettings(db);
    expect(settings.theme).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  });

  it('does not let a slow boot undo a theme picked meanwhile', async () => {
    const booting = initSettings(db);
    await setTheme('light', db);
    await booting;
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect((await db.settings.get('app'))?.theme).toBe('light');
  });

  it('keeps the theme in index.html in step with the storage key', () => {
    const html = readFileSync(path.resolve(import.meta.dirname, '../../index.html'), 'utf8');
    const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '';
    expect(script).toContain(`'${THEME_STORAGE_KEY}'`);

    // And it really does what it says, with no app code loaded.
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    new Function(script)();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    document.documentElement.removeAttribute('data-theme');
    localStorage.removeItem(THEME_STORAGE_KEY);
    new Function(script)();
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });
});

describe('persistent storage', () => {
  it('asks once, then never again', async () => {
    const manager = {
      persisted: vi.fn().mockResolvedValue(false),
      persist: vi.fn().mockResolvedValue(true),
    } as unknown as StorageManager;
    expect(await requestPersistentStorageOnce(localStorage, manager)).toBe(true);
    expect(await requestPersistentStorageOnce(localStorage, manager)).toBeNull();
    expect(manager.persist).toHaveBeenCalledTimes(1);
  });

  it('skips the prompt when storage is already persistent', async () => {
    const manager = {
      persisted: vi.fn().mockResolvedValue(true),
      persist: vi.fn(),
    } as unknown as StorageManager;
    expect(await requestPersistentStorageOnce(localStorage, manager)).toBe(true);
    expect(manager.persist).not.toHaveBeenCalled();
  });

  it('copes with browsers that have no storage manager', async () => {
    expect(await requestPersistentStorageOnce(localStorage, undefined)).toBeNull();
  });

  it('is requested on boot', async () => {
    const persist = vi.fn().mockResolvedValue(true);
    vi.stubGlobal('navigator', {
      ...navigator,
      storage: { persist, persisted: async () => false },
    });
    await initSettings(db);
    await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
  });
});
