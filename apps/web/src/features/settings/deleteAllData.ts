import type { OffleadDB } from '../../lib/db/schema';
import { geo } from '../../lib/platform/geo';
// The app database loads on demand, like lib/settings (Dexie stays out of the shell chunk).
import { reloadSettings } from '../../lib/settings';
import { clearTelemetryQueue, setUsageCounts } from '../../lib/telemetry';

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
 * "Delete all data" (SPEC F10): clears the native walk journals (Android), the offline map tile
 * cache and other Cache Storage, the app's keys in localStorage and sessionStorage, and every
 * Dexie table, then puts first-run settings back, so the app is as it was on day one.
 * Journals go first: if that throws, nothing is half-deleted from the page's side.
 *
 * What the web layer cannot reach, and needs native code (privacy audit PRIV-04): the Android
 * WebView's own HTTP cache, and the exports folder (`files/exports`, debug and spike builds).
 * Server reports hold no walk and age out after 90 days.
 */
export async function deleteAllData(
  database?: OffleadDB,
  journal: Pick<typeof geo.journal, 'list' | 'clear'> = geo.journal,
): Promise<void> {
  const db = database ?? (await import('../../lib/db/schema')).db;
  for (const walkId of await journal.list()) await journal.clear(walkId);
  let cacheError: unknown;
  let cacheFailed = false;
  await clearCaches().catch((error: unknown) => {
    cacheFailed = true;
    cacheError = error;
  });
  await db.transaction('rw', db.tables, async () => {
    await Promise.all(db.tables.map((table) => table.clear()));
  });
  // First-run settings mean counters are back to their default (on), and the queue is emptied.
  setUsageCounts(true);
  clearTelemetryQueue();
  removeAppKeys(() => window.localStorage);
  removeAppKeys(() => window.sessionStorage);
  await reloadSettings(db);
  // Everything else is gone; tell the screen the one thing that was not.
  if (cacheFailed) throw cacheError;
}
