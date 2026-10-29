// Settings store (SPEC §11 `settings`, F10). One Dexie row, key 'app'.
//
// Dexie is the source of truth. IndexedDB is asynchronous, so it can't decide
// the first paint: the theme is mirrored to localStorage under THEME_STORAGE_KEY
// and the inline script in index.html applies it before the app loads. After
// Dexie answers, the stored value wins and the mirror is corrected.
import { DEFAULT_PACE, type Settings } from '@offlead/core';
import { useSyncExternalStore } from 'react';
import type { OffleadDB } from './db/schema';
import { syncThemeChrome } from './platform/themeChrome';

/**
 * The settings row as the app keeps it. There is no install id any more (decision 67): core's
 * `Settings` still lists `installId` until the Orchestrator drops it, so rows are typed without
 * it here and written with one cast (`toRow`). A row from before is cleaned on the first load.
 */
export type AppSettings = Omit<Settings, 'installId'>;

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

const THEMES: readonly ThemeChoice[] = ['system', 'light', 'dark'];
const UNITS: readonly UnitsChoice[] = ['km', 'mi'];

/** First-run values. */
export function defaultSettings(): AppSettings {
  return {
    key: 'app',
    metresPerMinute: DEFAULT_PACE.metresPerMinute,
    metresPerStep: DEFAULT_PACE.metresPerStep,
    units: 'km',
    theme: 'system',
  };
}

/** The stored row's type in core still has `installId` (see `AppSettings`). */
function toRow(settings: AppSettings): Settings {
  return settings as Settings;
}

/**
 * Fills anything missing or invalid in a stored row from the defaults, and drops the legacy
 * install id (decision 67), so a row from before is rewritten once without it.
 */
function sanitise(stored: AppSettings & { installId?: unknown }): AppSettings {
  const defaults = defaultSettings();
  const row: AppSettings & { installId?: unknown } = { ...stored };
  delete row.installId;
  return {
    ...defaults,
    ...row,
    key: 'app',
    theme: THEMES.includes(row.theme) ? row.theme : defaults.theme,
    units: UNITS.includes(row.units) ? row.units : defaults.units,
    metresPerMinute: row.metresPerMinute > 0 ? row.metresPerMinute : defaults.metresPerMinute,
    metresPerStep: row.metresPerStep > 0 ? row.metresPerStep : defaults.metresPerStep,
  };
}

/**
 * Reads the settings row, creating it on first run. The read and write share
 * one transaction, so two callers at once (React StrictMode) or two
 * connections (two tabs) create one row.
 */
export async function loadSettings(
  database?: OffleadDB,
): Promise<{ settings: AppSettings; created: boolean }> {
  const db = database ?? (await appDatabase());
  return db.transaction('rw', db.settings, async () => {
    const row = await db.settings.get('app');
    const settings = row ? sanitise(row) : defaultSettings();
    if (!row || JSON.stringify(row) !== JSON.stringify(settings)) {
      await db.settings.put(toRow(settings));
    }
    return { settings, created: !row };
  });
}

/**
 * Writes a partial update; `key` can't be changed. Once saved,
 * the new row is published to `useSettings`, so every screen sees it.
 */
export async function updateSettings(
  patch: Partial<Omit<AppSettings, 'key'>>,
  database?: OffleadDB,
): Promise<AppSettings> {
  const db = database ?? (await appDatabase());
  const saved = await db.transaction('rw', db.settings, async () => {
    const row = await db.settings.get('app');
    const next = sanitise({ ...(row ?? defaultSettings()), ...patch });
    await db.settings.put(toRow(next));
    return next;
  });
  publishSettings(saved);
  return saved;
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
 * decides), mirrors the choice for the next first paint, and updates the
 * browser's `theme-color` and the Android system bars (see themeChrome).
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
  syncThemeChrome(theme);
}

function isFirefox(): boolean {
  return typeof navigator !== 'undefined' && /Firefox\//.test(navigator.userAgent);
}

/**
 * Asks the browser to keep our data when storage is tight, unless it already
 * does. Cheap to repeat, so it runs at every boot and can be called again
 * whenever the app holds something worth protecting (T15 calls it after the
 * first saved walk). Firefox shows a permission prompt for this, so there it
 * only runs after a user action: pass `afterUserAction`.
 * Resolves to whether storage is now persistent, or null if unknown or skipped.
 */
export async function requestPersistence(
  options: { afterUserAction?: boolean } = {},
  manager: StorageManager | undefined = typeof navigator === 'undefined'
    ? undefined
    : navigator.storage,
): Promise<boolean | null> {
  try {
    if (!manager?.persist) return null;
    if (isFirefox() && !options.afterUserAction) return null;
    if (await manager.persisted?.()) return true;
    return await manager.persist();
  } catch {
    return null;
  }
}

// A tiny external store so every screen sees the same settings and a theme
// change repaints at once. Zustand would be overkill for a few values.
export type SettingsStatus = 'loading' | 'ready' | 'error';

interface StoreState {
  status: SettingsStatus;
  /** null while loading; the saved row when ready; in-memory defaults on error. */
  settings: AppSettings | null;
  theme: ThemeChoice;
}

let state: StoreState = { status: 'loading', settings: null, theme: readStoredTheme() };
const listeners = new Set<() => void>();

function publish(next: Partial<StoreState>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

/** Shows a saved row to every `useSettings` reader (the status stays as it is). */
function publishSettings(settings: AppSettings) {
  publish({ settings });
}

/** The settings every screen currently sees, or null before the first read. */
export function currentSettings(): AppSettings | null {
  return state.settings;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

let booting: Promise<AppSettings> | null = null;
/** True once the user has picked a theme this session; boot must not undo it. */
let themeChosen = false;

function errorName(error: unknown): string {
  // DOMExceptions aren't always `instanceof Error`; the name is all we log.
  if (typeof error === 'object' && error !== null && 'name' in error) return String(error.name);
  return 'unknown';
}

/**
 * Called once at start-up (main.tsx): loads or creates the row, reconciles the
 * theme, and asks for persistent storage. Never rejects: if the database is
 * blocked or throws (private windows, a full disk, a broken profile), the
 * status becomes 'error' and the screens run on in-memory defaults. The next
 * call retries. Only the error's name is logged, never settings or coordinates.
 */
export function initSettings(db?: OffleadDB): Promise<AppSettings> {
  booting ??= (async () => {
    try {
      const { settings } = await loadSettings(db);
      if (themeChosen) publish({ status: 'ready', settings });
      else {
        applyTheme(settings.theme);
        publish({ status: 'ready', settings, theme: settings.theme });
      }
      void requestPersistence();
      return settings;
    } catch (error) {
      booting = null; // so a later call can retry
      console.warn('settings: could not open local storage:', errorName(error));
      const fallback = state.settings ?? defaultSettings();
      publish({ status: 'error', settings: fallback });
      return fallback;
    }
  })();
  return booting;
}

/** Applies at once, then saves; the screen never waits for IndexedDB. */
export async function setTheme(theme: ThemeChoice, db?: OffleadDB): Promise<void> {
  themeChosen = true;
  applyTheme(theme);
  publish({ theme });
  try {
    await updateSettings({ theme }, db);
  } catch (error) {
    // The choice still holds for this session, and in the first-paint mirror.
    console.warn('settings: could not save the theme:', errorName(error));
    publish({ status: 'error', settings: state.settings ?? defaultSettings() });
  }
}

export function useSettings(): { status: SettingsStatus; settings: AppSettings | null } {
  const status = useSyncExternalStore(
    subscribe,
    () => state.status,
    () => 'loading' as const,
  );
  const settings = useSyncExternalStore(
    subscribe,
    () => state.settings,
    () => null,
  );
  return { status, settings };
}

export function useTheme(): readonly [ThemeChoice, (theme: ThemeChoice) => Promise<void>] {
  const theme = useSyncExternalStore(
    subscribe,
    () => state.theme,
    () => 'system' as const,
  );
  return [theme, setTheme] as const;
}

/**
 * After "Delete all data": reads the (now empty) database again, which creates
 * first-run settings, and shows them to every screen with the default theme.
 * The settings table must already be cleared.
 */
export async function reloadSettings(db?: OffleadDB): Promise<AppSettings> {
  const { settings } = await loadSettings(db);
  booting = null;
  themeChosen = false;
  applyTheme(settings.theme);
  publish({ status: 'ready', settings, theme: settings.theme });
  return settings;
}

/** Test helper: forgets the in-memory store (not the database). */
export function resetSettingsStoreForTests(): void {
  booting = null;
  themeChosen = false;
  state = { status: 'loading', settings: null, theme: readStoredTheme() };
}
