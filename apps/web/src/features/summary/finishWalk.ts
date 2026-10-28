// Contract (Orchestrator); T15 owns and extends it. T12 calls `finishWalk`
// when a walk ends, then navigates to `summaryPath(walk.id)`. It turns the
// draft (raw fixes only) into a finished walk: summary fields filled,
// `recording` removed, parksSeen updated, all in one Dexie transaction.
import { DEFAULT_PACE, applyParksSeen, summariseWalk, type Walk } from '@offlead/core';
import { db as defaultDb, type OffleadDB } from '../../lib/db/schema';

export async function finishWalk(
  walkId: string,
  endedAt = Date.now(),
  db: OffleadDB = defaultDb,
): Promise<Walk> {
  return db.transaction('rw', db.walks, db.parksSeen, db.settings, async () => {
    const draft = await db.walks.get(walkId);
    if (!draft) throw new Error(`No walk ${walkId}`);
    if (!draft.recording) return draft;
    const settings = await db.settings.get('app');
    const pace = settings
      ? { metresPerMinute: settings.metresPerMinute, metresPerStep: settings.metresPerStep }
      : DEFAULT_PACE;
    const seen = await db.parksSeen.toArray();
    const summary = summariseWalk({
      track: draft.track,
      startedAt: draft.startedAt,
      endedAt,
      pauses: draft.pauses,
      pace,
      seenParkIds: seen.map((p) => p.parkId),
    });
    const { updated } = applyParksSeen(seen, summary.parksPassed, endedAt);
    await db.parksSeen.bulkPut(updated);
    const walk: Walk = {
      ...draft,
      endedAt: summary.endedAt,
      durationSec: summary.durationSec,
      movingSec: summary.movingSec,
      distanceM: summary.distanceM,
      stepsEst: summary.stepsEst,
      greenShare: summary.greenShare,
      parksPassed: summary.parksPassed,
      newParks: summary.newParks,
    };
    delete walk.recording;
    await db.walks.put(walk);
    return walk;
  });
}
