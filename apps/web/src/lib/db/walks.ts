// Contract (Orchestrator): finished walks for the Walks tab (T19), the Stats
// tab (T20) and anything else that lists past walks. Drafts (`recording`)
// are never listed: they belong to the walking screen's recovery prompt.
import type { Walk } from '@offlead/core';
import { db as defaultDb, type OffleadDB } from './schema';

/** Finished walks, newest first. */
export async function finishedWalks(db: OffleadDB = defaultDb): Promise<Walk[]> {
  const walks = await db.walks.orderBy('startedAt').reverse().toArray();
  return walks.filter((w) => !w.recording);
}

/**
 * One finished walk with its full track (what the GPX export reads), or undefined when there is
 * no such walk or it is still a draft.
 */
export async function finishedWalk(
  id: string,
  db: OffleadDB = defaultDb,
): Promise<Walk | undefined> {
  const walk = await db.walks.get(id);
  return walk && !walk.recording ? walk : undefined;
}
