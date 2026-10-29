import { Capacitor } from '@capacitor/core';
import type { OffleadDB } from '../../lib/db/schema';
import { geo } from '../../lib/platform/geo';
import { OffleadNative } from '../../lib/platform/offleadNative';
// The app database loads on demand, like lib/settings (Dexie stays out of the shell chunk).
import { reloadSettings, updateSettings } from '../../lib/settings';
import { clearTelemetryQueue, setUsageCounts, usageCountsEnabled } from '../../lib/telemetry';

/** Keys the app writes to localStorage and sessionStorage start with `offlead.` (dev tools with `offlead:`). */
const APP_KEY = /^offlead[.:]/;

function removeAppKeys(area: () => Storage): void {
  try {
    const storage = area();
    for (const key of Object.keys(storage)) if (APP_KEY.test(key)) storage.removeItem(key);
  } catch {
    // Blocked storage (private mode): nothing was kept there.
  }
}

/**
 * Empties Cache Storage: the offline map tiles (`offlead-tiles-v1`, whose tile numbers trace
 * where the walker has been) and any other cache this origin made. Every cache is deleted even
 * if one fails; the first failure is thrown afterwards.
 */
async function clearCaches(): Promise<void> {
  if (typeof caches === 'undefined') return;
  const names = await caches.keys();
  const results = await Promise.allSettled(names.map((name) => caches.delete(name)));
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw (failed as PromiseRejectedResult).reason;
}

/**
 * What the page cannot reach (privacy audit PRIV-04): on Android, the WebView's own HTTP cache
 * and the exports folder (`files/exports`, debug and spike builds). Nothing to do on the web.
 */
export async function clearNativeWebData(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  await OffleadNative.clearWebData();
}

/** Set across the reload after "Delete all data", so the reloaded Settings can say it's done. */
export const DELETE_DONE_KEY = 'offlead.settings.deleteDone';

/**
 * After "Delete all data" (review S8): a hard reload, so nothing the running page still
 * holds survives (decoded loop lines, MapLibre's tiles round home, memos, the router's
 * `history.state` with a loop and its start). It lands back on Settings, which says it's done.
 */
export function reloadAfterDelete(
  location: Pick<Location, 'replace'> = window.location,
  path = '/settings',
): void {
  try {
    window.sessionStorage.setItem(DELETE_DONE_KEY, '1');
  } catch {
    // Private mode: the reload still happens, without the "done" line.
  }
  location.replace(path);
}

/**
 * Whether this page is the reload after "Delete all data". Only reads, so it is safe in a
 * render: React can render a screen and throw that render away (a store update that lands
 * mid-render restarts it), so a read that also removed the flag lost it (release test, 29 Oct).
 */
export function deleteDonePending(): boolean {
  try {
    return window.sessionStorage.getItem(DELETE_DONE_KEY) === '1';
  } catch {
    return false;
  }
}

/** Forgets the flag, once the screen that says it's done has been committed. */
export function clearDeleteDone(): void {
  try {
    window.sessionStorage.removeItem(DELETE_DONE_KEY);
  } catch {
    // Blocked storage: there was no flag to forget.
  }
}

/**
 * "Delete all data" (SPEC F10): clears the native walk journals (Android), the offline map tile
 * cache and other Cache Storage, the WebView's HTTP cache and the export files (Android: `files/exports`, and `cache/share` where the last share card or GPX file sits), the
 * app's keys in localStorage and sessionStorage, and every Dexie table, then puts first-run
 * settings back, so the app is as it was on day one, except that usage counts stay off if the
 * walker had switched them off. The caller then reloads the app (`reloadAfterDelete`).
 * Journals go first: if that throws, nothing is half-deleted from the page's side. A cache that
 * cannot be cleared does not stop the rest; the first such failure is thrown at the end.
 * Server reports hold no walk, nothing that links them to anyone after their day, and age out
 * after 90 days.
 */
export async function deleteAllData(
  database?: OffleadDB,
  journal: Pick<typeof geo.journal, 'list' | 'clear'> = geo.journal,
  clearNative: () => Promise<void> = clearNativeWebData,
): Promise<void> {
  const db = database ?? (await import('../../lib/db/schema')).db;
  // The walker's usage-counts choice survives: deleting data is no reason to opt them back
  // in (S7, PRIV-06). Everything else goes back to first-run defaults.
  const usageCounts = usageCountsEnabled();
  for (const walkId of await journal.list()) await journal.clear(walkId);
  let cacheError: unknown;
  let cacheFailed = false;
  const remember = (error: unknown) => {
    if (cacheFailed) return;
    cacheFailed = true;
    cacheError = error;
  };
  await clearCaches().catch(remember);
  await clearNative().catch(remember);
  await db.transaction('rw', db.tables, async () => {
    await Promise.all(db.tables.map((table) => table.clear()));
  });
  clearTelemetryQueue();
  removeAppKeys(() => window.localStorage);
  removeAppKeys(() => window.sessionStorage);
  // After the keys are gone, so the "off" mirror is written again when it was off.
  setUsageCounts(usageCounts);
  await reloadSettings(db);
  if (!usageCounts) await updateSettings({ shareUsageCounts: false }, db);
  // Everything else is gone; tell the screen the one thing that was not.
  if (cacheFailed) throw cacheError;
}
