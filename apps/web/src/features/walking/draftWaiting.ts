import { db } from '../../lib/db/schema';
import { geo } from '../../lib/platform/geo';
import { findDrafts, recoverJournals } from './recovery';

/**
 * Folds any native journals into their drafts (deleting orphans), then says
 * whether a walk is waiting to be resumed or saved. Loaded on demand by
 * `RecoveryGate`, so Dexie stays out of the app shell.
 */
export async function draftWaiting(): Promise<boolean> {
  await recoverJournals(db, geo.journal);
  return (await findDrafts(db)).length > 0;
}
