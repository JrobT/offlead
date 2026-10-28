import { DEFAULT_PACE } from '@offlead/core';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OffleadDB } from './db/schema';
import {
  THEME_STORAGE_KEY,
  currentSettings,
  applyTheme,
  initSettings,
  loadSettings,
  readStoredTheme,
  requestPersistence,
  resetSettingsStoreForTests,
  setTheme,
  useSettings,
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

describe('updateSettings republishes', () => {
  function Probe() {
    const { settings } = useSettings();
    return <p data-testid="units">{settings?.units ?? 'none'}</p>;
  }

  it('shows the saved row to useSettings readers at once', async () => {
    render(<Probe />);
    expect(screen.getByTestId('units').textContent).toBe('none');
    await act(async () => {
      await updateSettings({ units: 'mi' }, db);
    });
    expect(screen.getByTestId('units').textContent).toBe('mi');
    cleanup();
  });

  it('keeps the first-run installId and merges later patches into the published row', async () => {
    const first = await updateSettings({ units: 'mi' }, db);
    const second = await updateSettings({ lastGoal: { kind: 'time', minutes: 40 } }, db);
    expect(currentSettings()).toEqual(second);
    expect(second.installId).toBe(first.installId);
    expect(second.units).toBe('mi');
  });

  it('publishes nothing when the write fails', async () => {
    db.close();
    await updateSettings({ units: 'mi' }, db).catch(() => undefined);
    expect(currentSettings()).toBeNull();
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
  const manager = (persisted: boolean, persist = vi.fn().mockResolvedValue(true)) =>
    ({ persisted: vi.fn().mockResolvedValue(persisted), persist }) as unknown as StorageManager;

  it('asks every time storage is not yet persistent (no "asked once" flag)', async () => {
    const m = manager(false);
    expect(await requestPersistence({}, m)).toBe(true);
    expect(await requestPersistence({}, m)).toBe(true);
    expect(m.persist).toHaveBeenCalledTimes(2);
  });

  it('skips the prompt when storage is already persistent', async () => {
    const m = manager(true);
    expect(await requestPersistence({}, m)).toBe(true);
    expect(m.persist).not.toHaveBeenCalled();
  });

  it('copes with browsers that have no storage manager, or one that throws', async () => {
    expect(await requestPersistence({}, undefined)).toBeNull();
    const throwing = {
      persisted: vi.fn().mockRejectedValue(new Error('no')),
      persist: vi.fn(),
    } as unknown as StorageManager;
    expect(await requestPersistence({}, throwing)).toBeNull();
  });

  it('on Firefox waits for a user action', async () => {
    vi.stubGlobal('navigator', {
      ...navigator,
      userAgent: 'Mozilla/5.0 Gecko/20100101 Firefox/130.0',
    });
    const m = manager(false);
    expect(await requestPersistence({}, m)).toBeNull();
    expect(m.persist).not.toHaveBeenCalled();
    expect(await requestPersistence({ afterUserAction: true }, m)).toBe(true);
    expect(m.persist).toHaveBeenCalledTimes(1);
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

describe('failed loads', () => {
  const blocked = () => {
    const broken = new OffleadDB(`test-broken-${n++}`);
    broken.settings.get = (() =>
      Promise.reject(
        new DOMException('blocked', 'SecurityError'),
      )) as unknown as typeof broken.settings.get;
    return broken;
  };

  function Probe() {
    const { status, settings } = useSettings();
    return <output data-testid="probe">{`${status}:${settings ? settings.units : 'none'}`}</output>;
  }

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(cleanup);

  it('reports loading, then ready', async () => {
    render(<Probe />);
    expect(screen.getByTestId('probe').textContent).toBe('loading:none');
    await act(async () => {
      await initSettings(db);
    });
    expect(screen.getByTestId('probe').textContent).toBe('ready:km');
  });

  it('falls back to in-memory defaults, with status "error", when the database throws', async () => {
    const broken = blocked();
    render(<Probe />);
    let settings: Awaited<ReturnType<typeof initSettings>> | undefined;
    await act(async () => {
      settings = await initSettings(broken);
    });
    expect(settings).toMatchObject({ key: 'app', units: 'km', theme: 'system' });
    expect(screen.getByTestId('probe').textContent).toBe('error:km');
    // Nothing sensitive is logged: just which error it was.
    expect(console.warn).toHaveBeenCalledWith(expect.any(String), 'SecurityError');
    broken.close();
  });

  it('retries on the next call and recovers', async () => {
    const broken = blocked();
    const first = await initSettings(broken);
    const retry = await initSettings(db);
    expect(retry.installId).not.toBe(first.installId);
    expect((await db.settings.get('app'))?.installId).toBe(retry.installId);
    broken.close();
  });

  it('keeps the same fallback installId for the whole session', async () => {
    const broken = blocked();
    const a = await initSettings(broken);
    const b = await initSettings(broken);
    expect(b.installId).toBe(a.installId);
    broken.close();
  });

  it('still applies a theme choice when saving fails', async () => {
    const broken = blocked();
    await setTheme('dark', broken);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    broken.close();
  });
});

describe('two connections', () => {
  it('first run on two connections at once creates one row and one installId', async () => {
    const name = `test-two-${n++}`;
    const a = new OffleadDB(name);
    const b = new OffleadDB(name);
    try {
      const [first, second] = await Promise.all([loadSettings(a), loadSettings(b)]);
      expect(first.settings.installId).toBe(second.settings.installId);
      expect([first.created, second.created].filter(Boolean)).toHaveLength(1);
      expect(await a.settings.count()).toBe(1);
      expect(await b.settings.count()).toBe(1);
    } finally {
      a.close();
      b.close();
    }
  });

  it('a change on one connection is seen by the other', async () => {
    const name = `test-two-${n++}`;
    const a = new OffleadDB(name);
    const b = new OffleadDB(name);
    try {
      await loadSettings(a);
      await updateSettings({ units: 'mi' }, a);
      expect((await loadSettings(b)).settings.units).toBe('mi');
    } finally {
      a.close();
      b.close();
    }
  });
});

describe('theme-color meta', () => {
  beforeEach(() => {
    document.head.innerHTML =
      '<meta name="theme-color" content="#111111" media="(prefers-color-scheme: light)">' +
      '<meta name="theme-color" content="#222222" media="(prefers-color-scheme: dark)">';
  });
  afterEach(() => {
    document.head.innerHTML = '';
    document.documentElement.style.removeProperty('--ol-bg');
  });

  it('follows a forced theme and restores the originals for "system"', () => {
    document.documentElement.style.setProperty('--ol-bg', 'rgb(1, 2, 3)');
    const contents = () =>
      [...document.querySelectorAll('meta[name="theme-color"]')].map((m) =>
        m.getAttribute('content'),
      );
    applyTheme('dark');
    expect(contents()).toEqual(['rgb(1, 2, 3)', 'rgb(1, 2, 3)']);
    applyTheme('system');
    expect(contents()).toEqual(['#111111', '#222222']);
  });
});
