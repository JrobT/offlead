// Contract (Orchestrator), now owned by T15. T12 calls `finishWalk` when a walk
// ends, then navigates to `summaryPath(walk.id)`. It turns the draft (raw
// fixes only) into a finished walk: summary fields filled, `recording`
// removed, parksSeen updated, all in one Dexie transaction. Calling it again
// for a finished walk changes nothing (parks are not counted twice). The draft's
// fixes are read from its chunks and the finished walk is compacted into one row
// with its whole track (schema v2, walking review S10).
//
// Green share and parks without map data. The client has no park or green
// polygons yet (the pipeline's T22/T23 deliver them), so they cannot be
// measured from the track. Instead they come from the loop that was walked,
// and only when the walk really followed it:
//   - followed: at least FOLLOW_MIN_SHARE of the cleaned track lies within
//     FOLLOW_RADIUS_M of the loop's line. A free walk (no `loopId`, loop not
//     stored, or a different route) gets greenShare 0 and no parks. The
//     summary shows 0 as "–" (not measured) rather than "0%". So does a walk
//     that covered less than MIN_PROGRESS of the loop (standing at the start).
//   - greenShare is the loop's own value. It is a ratio, so walking part of the
//     loop keeps it (the walked part is assumed to be as green as the whole).
//   - parksPassed are the loop's parks in loop order, scaled by progress
//     (walked distance / loop distance, at most 1): a half-walked loop with
//     four parks passes the first two. Past PROGRESS_ALL the whole list counts.
//   - newParks are the passed parks not yet in `parksSeen` (each park is new
//     exactly once). When real polygons arrive, replace `measuresFromLoop`
//     with `summariseWalk({ greenAreas, parks })`; nothing else changes.
import { DEFAULT_PACE, summariseWalk, type Walk } from '@offlead/core';
import { purgeStaleLoops } from '../../lib/db/loops';
import { recordParksPassed } from '../../lib/db/parksSeen';
import { db as defaultDb, type OffleadDB } from '../../lib/db/schema';
import { putCompacted, readWalk } from '../../lib/db/walks';
import { trackWalkCompleted } from '../../lib/telemetry';
import { measuresFromLoop } from './loopMeasures';
import { countCompletedWalk } from './review';

export * from './loopMeasures';

/**
 * `clockOffsetMs` is the fix clock minus the page clock, as the recorder last saw it (review
 * N7). The draft's pauses are in the fix's clock and its start and `endedAt` in the page's, so
 * the summary moves the start and end onto the fix clock before it clips the pauses to them.
 * The stored start and end stay on the page clock. 0 (no recorder) leaves the clocks as they are.
 */
export async function finishWalk(
  walkId: string,
  endedAt = Date.now(),
  db: OffleadDB = defaultDb,
  clockOffsetMs = 0,
): Promise<Walk> {
  const {
    walk: finished,
    loopM,
    didFinish,
  } = await db.transaction(
    'rw',
    [db.walks, db.walkChunks, db.parksSeen, db.settings, db.loops],
    async () => {
      const draft = await readWalk(db, walkId);
      if (!draft) throw new Error(`No walk ${walkId}`);
      if (!draft.recording) return { walk: draft, loopM: undefined, didFinish: false };
      const settings = await db.settings.get('app');
      const pace = settings
        ? { metresPerMinute: settings.metresPerMinute, metresPerStep: settings.metresPerStep }
        : DEFAULT_PACE;
      const summary = summariseWalk({
        track: draft.track,
        startedAt: draft.startedAt + clockOffsetMs,
        endedAt: endedAt + clockOffsetMs,
        pauses: draft.pauses,
        pace,
      });
      const loop = draft.loopId ? await db.loops.get(draft.loopId) : undefined;
      const measures = measuresFromLoop(summary, loop);
      const newParks = await recordParksPassed(db, measures.parksPassed, endedAt);
      const walk: Walk = {
        ...draft,
        endedAt,
        durationSec: summary.durationSec,
        movingSec: summary.movingSec,
        distanceM: summary.distanceM,
        stepsEst: summary.stepsEst,
        greenShare: measures.greenShare,
        parksPassed: measures.parksPassed,
        newParks,
      };
      delete walk.recording;
      delete walk.startPoint;
      await putCompacted(db, walk);
      return { walk, loopM: loop?.distanceM, didFinish: true };
    },
  );
  // Counted once the transaction has committed, and only by the call that did the finish.
  if (didFinish) {
    trackWalkCompleted(finished.durationSec, finished.distanceM, loopM);
    countCompletedWalk(finished.durationSec);
  }
  // Housekeeping after the walk is safe: it must never fail or delay the summary.
  await purgeStaleLoops(db).catch(() => 0);
  return finished;
}
