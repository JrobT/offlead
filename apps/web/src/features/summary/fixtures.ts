// A London walk for the summary's tests and e2e: the core's synthetic walker
// on a synthetic loop around Clapham. No real recording, nothing personal.
import {
  DEFAULT_PACE,
  encodePolyline,
  loopId,
  SCHEMA_VERSION,
  summariseWalk,
  type Loop,
  type Walk,
} from '@offlead/core';
import { measuresFromLoop } from './loopMeasures';
import { syntheticLoop, syntheticWalk } from '../../../../../packages/core/src/syntheticWalk';

const loopLine = syntheticLoop(900, 600, 15);
const geometry = encodePolyline(loopLine);

export const fixtureLoop: Loop = {
  id: loopId(geometry),
  geometry,
  distanceM: 2830,
  estDurationSec: 1900,
  greenShare: 0.78,
  offLead: { score: 0.7, confidence: 0.4, source: 'estimate' },
  pins: [],
  parksPassed: ['park-clapham-common', 'park-eagle-pond', 'park-cedars'],
  autoName: 'Clapham Common loop',
  seed: 1,
  start: { lat: loopLine[0]![1], lng: loopLine[0]![0] },
  createdAt: Date.UTC(2026, 9, 27, 6, 0, 0),
};

/**
 * A draft (still recording): raw fixes along the loop, with GPS faults. `fraction`
 * walks only the first part of the loop.
 */
export function fixtureDraft(
  id: string,
  options: { fraction?: number; loopId?: string | null; startT?: number } = {},
): Walk {
  const { fraction = 1, startT = Date.UTC(2026, 9, 27, 7, 0, 0) } = options;
  const path = loopLine.slice(0, Math.max(2, Math.round(loopLine.length * fraction)));
  const walked = syntheticWalk(path, { seed: 7, startT });
  return {
    id,
    startedAt: startT,
    endedAt: 0,
    durationSec: 0,
    movingSec: 0,
    distanceM: 0,
    stepsEst: 0,
    goal: { kind: 'time', minutes: 40 },
    track: walked.fixes,
    greenShare: 0,
    parksPassed: [],
    newParks: [],
    ...(options.loopId === null ? {} : { loopId: options.loopId ?? fixtureLoop.id }),
    schemaVersion: SCHEMA_VERSION,
    syncState: 'local',
    recording: true,
  };
}

/** When the draft's last fix was taken, i.e. a sensible `endedAt`. */
export const endOf = (walk: Walk): number => walk.track[walk.track.length - 1]!.t;

/** A finished walk, as `finishWalk` would store it (pure, so e2e can seed it). */
export function fixtureFinished(
  id: string,
  options: Parameters<typeof fixtureDraft>[1] & { durationSec?: number } = {},
): Walk {
  const draft = fixtureDraft(id, options);
  const summary = summariseWalk({
    track: draft.track,
    startedAt: draft.startedAt,
    endedAt: endOf(draft),
    pace: DEFAULT_PACE,
  });
  const measures = measuresFromLoop(summary, options.loopId === null ? undefined : fixtureLoop);
  const walk: Walk = {
    ...draft,
    endedAt: summary.endedAt,
    durationSec: options.durationSec ?? summary.durationSec,
    movingSec: summary.movingSec,
    distanceM: summary.distanceM,
    stepsEst: summary.stepsEst,
    greenShare: measures.greenShare,
    parksPassed: measures.parksPassed,
    newParks: measures.parksPassed,
  };
  delete walk.recording;
  return walk;
}
