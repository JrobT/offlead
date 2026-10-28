import type { OffleadDB } from '../../lib/db/schema';
import { geo } from '../../lib/platform/geo';
// The app database loads on demand, like lib/settings (Dexie stays out of the shell chunk).
import { reloadSettings } from '../../lib/settings';
import { clearTelemetryQueue } from '../../lib/telemetry';

/**
 * "Delete all data" (SPEC F10): clears the native walk journals (Android), empties every
 * Dexie table, then puts first-run settings back, so the app is as it was on day one.
 * Journals go first: if that throws, nothing is half-deleted from the page's side.
 * Server reports are anonymous and stay.
 */
export async function deleteAllData(
  database?: OffleadDB,
  journal: Pick<typeof geo.journal, 'list' | 'clear'> = geo.journal,
): Promise<void> {
  const db = database ?? (await import('../../lib/db/schema')).db;
  for (const walkId of await journal.list()) await journal.clear(walkId);
  await db.transaction('rw', db.tables, async () => {
    await Promise.all(db.tables.map((table) => table.clear()));
  });
  clearTelemetryQueue();
  await reloadSettings(db);
}
