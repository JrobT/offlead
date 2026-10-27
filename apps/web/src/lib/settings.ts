// Settings store (SPEC §11 `settings`, F10). One Dexie row, key 'app'.
//
// Dexie is the source of truth. IndexedDB is asynchronous, so it can't decide
// the first paint: the theme is mirrored to localStorage under THEME_STORAGE_KEY
// and the inline script in index.html applies it before the app loads. After
// Dexie answers, the stored value wins and the mirror is corrected.
import { DEFAULT_PACE, type Settings } from '@offlead/core';
import { useSyncExternalStore } from 'react';
import type { OffleadDB } from './db/schema';

export type ThemeChoice = Settings['theme'];
export type UnitsChoice = Settings['units'];

/**
 * Dexie is about 30 KB gzip, so the app database is imported on first use
 * (right after the first render), not in the shell chunk (SPEC §13: shell
 * JS <= 150 KB gzip). Tests pass their own database and never reach this.
 */
async function appDatabase(): Promise<OffleadDB> {
  return (await import('./db/schema')).db;
}

/** Also read by the inline script in index.html (a test keeps them in step). */
export const THEME_STORAGE_KEY = 'offlead.theme';
const PERSIST_ASKED_KEY = 'offlead.persistAsked';

const THEMES: readonly ThemeChoice[] = ['system', 'light', 'dark'];
const UNITS: readonly UnitsChoice[] = ['km', 'mi'];

/** First-run values. `installId` is random and never leaves the device unhashed. */
export function defaultSettings(): Settings {
  return {
    key: 'app',
    metresPerMinute: DEFAULT_PACE.metresPerMinute,
    metresPerStep: DEFAULT_PACE.metresPerStep,
    units: 'km',
    theme: 'system',
    installId: crypto.randomUUID(),
  };
}

/** Fills anything missing or invalid in a stored row from the defaults. */
function sanitise(row: Settings): Settings {
  const defaults = defaultSettings();
  return {
    ...defaults,
    ...row,
    key: 'app',
    installId: row.installId || defaults.installId,
    theme: THEMES.includes(row.theme) ? row.theme : defaults.theme,
    units: UNITS.includes(row.units) ? row.units : defaults.units,
    metresPerMinute: row.metresPerMinute > 0 ? row.metresPerMinute : defaults.metresPerMinute,
    metresPerStep: row.metresPerStep > 0 ? row.metresPerStep : defaults.metresPerStep,
  };
}

/**
 * Reads the settings row, creating it on first run. The read and write share
 * one transaction, so two callers at once (React StrictMode) get one installId.
 */
export async function loadSettings(
  database?: OffleadDB,
): Promise<{ settings: Settings; created: boolean }> {
  const db = database ?? (await appDatabase());
  return db.transaction('rw', db.settings, async () => {
    const row = await db.settings.get('app');
    const settings = row ? sanitise(row) : defaultSettings();
    if (!row || JSON.stringify(row) !== JSON.stringify(settings)) await db.settings.put(settings);
    return { settings, created: !row };
  });
}

/** Writes a partial update; `key` and `installId` can't be changed. */
export async function updateSettings(
  patch: Partial<Omit<Settings, 'key' | 'installId'>>,
  database?: OffleadDB,
): Promise<Settings> {
  const db = database ?? (await appDatabase());
  return db.transaction('rw', db.settings, async () => {
    const row = await db.settings.get('app');
    const next = sanitise({ ...(row ?? defaultSettings()), ...patch });
    await db.settings.put(next);
    return next;
  });
}

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Reads the first-paint mirror; 'system' when there is none. */
export function readStoredTheme(storage: Storage | null = safeStorage()): ThemeChoice {
  try {
    const value = storage?.getItem(THEME_STORAGE_KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

/**
 * Sets `data-theme` on <html> ('system' removes it, so the media query
 * decides) and mirrors the choice for the next first paint.
 */
export function applyTheme(
  theme: ThemeChoice,
  root: HTMLElement = document.documentElement,
  storage: Storage | null = safeStorage(),
): void {
  if (theme === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme);
  try {
    if (theme === 'system') storage?.removeItem(THEME_STORAGE_KEY);
    else storage?.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Private mode or blocked storage: the theme still applies this session.
  }
}

/**
 * Asks the browser to keep our data when storage is tight. Asked once per
 * install (a flag in localStorage), because browsers decide from engagement
 * and nagging doesn't change the answer.
 */
export async function requestPersistentStorageOnce(
  storage: Storage | null = safeStorage(),
  manager: StorageManager | undefined = typeof navigator === 'undefined'
    ? undefined
    : navigator.storage,
): Promise<boolean | null> {
  try {
    if (!manager?.persist) return null;
    if (storage?.getItem(PERSIST_ASKED_KEY)) return null;
    storage?.setItem(PERSIST_ASKED_KEY, '1');
    if (await manager.persisted?.()) return true;
    return await manager.persist();
  } catch {
    return null;
  }
}

// A tiny external store so every screen sees the same settings and a theme
// change repaints at once. Zustand would be overkill for two values.
interface StoreState {
  settings: Settings | null;
  theme: ThemeChoice;
}

let state: StoreState = { settings: null, theme: readStoredTheme() };
const listeners = new Set<() => void>();

function publish(next: Partial<StoreState>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

let booting: Promise<Settings> | null = null;
/** True once the user has picked a theme this session; boot must not undo it. */
let themeChosen = false;

/**
 * Called once at start-up (main.tsx): loads or creates the row, reconciles the
 * theme, and asks for persistent storage. Safe to call twice.
 */
export function initSettings(db?: OffleadDB): Promise<Settings> {
  booting ??= (async () => {
    const { settings } = await loadSettings(db);
    if (themeChosen) publish({ settings });
    else {
      applyTheme(settings.theme);
      publish({ settings, theme: settings.theme });
    }
    void requestPersistentStorageOnce();
    return settings;
  })();
  return booting;
}

/** Applies at once, then saves; the screen never waits for IndexedDB. */
export async function setTheme(theme: ThemeChoice, db?: OffleadDB): Promise<void> {
  themeChosen = true;
  applyTheme(theme);
  publish({ theme });
  const settings = await updateSettings({ theme }, db);
  publish({ settings });
}

export function useSettings(): Settings | null {
  return useSyncExternalStore(
    subscribe,
    () => state.settings,
    () => null,
  );
}

export function useTheme(): readonly [ThemeChoice, (theme: ThemeChoice) => Promise<void>] {
  const theme = useSyncExternalStore(
    subscribe,
    () => state.theme,
    () => 'system' as const,
  );
  return [theme, setTheme] as const;
}

/** Test helper: forgets the in-memory store (not the database). */
export function resetSettingsStoreForTests(): void {
  booting = null;
  themeChosen = false;
  state = { settings: null, theme: readStoredTheme() };
}
