// From router candidates to the `Loop` records the cards show (T10). Pure:
// the hook does the fetching and saving, this does the scoring, picking,
// off-lead estimate and naming, all with `@offlead/core`.
//
// The Worker plans loops round the centre of the walker's grid square (decision 67), so they are
// scored as routed (a start-and-finish stem is where the shape metrics expect it) and each pick is
// then started at its point nearest the walker (`startNearest`). A loop's id is the hash of the
// routed line, so favourites, walks and "already shown" match it wherever the walker stands; its
// geometry is the started line.
import {
  encodePolyline,
  excludeShown,
  favouriteMatcher,
  FILL_TOLERANCE,
  alsoPasses,
  candidateLoopId,
  clearsUsualBar,
  crossesDogNo,
  EMPTY_DOG_DATA,
  greenAround,
  GREEN_AROUND_RADIUS_M,
  isLoopPin,
  loopDirection,
  nameLoops,
  OffLeadEstimator,
  minGreenShareFor,
  pickBest,
  pinsNearLine,
  placesPassed,
  SCORE_WEIGHTS,
  prepareAreas,
  ruleExposure,
  scoreCandidates,
  STREET_FILL_MAX_ROAD_SHARE,
  type AreaContext,
  type AreaInput,
  type DogData,
  type LatLng,
  type Line,
  type LoopCandidate,
  type LoopMode,
  type OffLeadScore,
  type Pace,
  type ScoredLoop,
  type Shortfall,
} from '@offlead/core';
import { strings } from '../../strings';
import {
  LIVESTOCK_NOTICE_M,
  waterBonus,
  waterStops,
  type NotedLoop,
  type WaterStops,
} from './loopNotes';
import { startNearest } from './startNearest';

/** Loops shown at once (SPEC F3). */
export const LOOPS_SHOWN = 3;

export interface ShownLoop {
  id: string;
  line: Line;
}

export interface RankInput {
  candidates: readonly LoopCandidate[];
  targetMeters: number;
  start: LatLng;
  area: Pick<AreaContext, 'green' | 'roads' | 'places' | 'coverage'>;
  /**
   * Dog pins, dog rules and green polygons from the dog-data PMTiles (T23, T38), when there are
   * any. The green joins the basemap's (a point is green if either has it),
   * dog parks lift the off-lead estimate, and pins within 50 m of a loop are
   * counted in its score and listed on it. Vets, dog cafes and bag dispensers are map-only and
   * count for nothing here. A loop that runs through a mapped `dog=no` area or along a `dog=no`
   * way is dropped before it is scored (see `crossesDogNo`).
   */
  dog?: DogData | undefined;
  /** Tracks of walks from the last 7 days (`recentTracks`). */
  recentTracks: readonly Line[];
  favouriteIds: readonly string[];
  /** Loops already shown for this query (a shuffle never repeats them). */
  shown: readonly ShownLoop[];
  pace: Pace;
  now: number;
  /**
   * Loop options (T39). The router applies them; here only `hot` counts: loops with mapped
   * drinking water about every 1.5 km rank higher, and each loop says how far apart it is.
   */
  modes?: readonly LoopMode[] | undefined;
}

export interface Ranked {
  /** Best first, at most LOOPS_SHOWN, with their notes (livestock, water). */
  loops: NotedLoop[];
  /** Null when LOOPS_SHOWN loops passed. */
  shortfall: Shortfall | null;
  /**
   * How many of `loops` clear every usual bar (`clearsUsualBar`). The others cleared only the
   * bars decision 70 lowers where little is green round the start; the app keeps topping up
   * while fewer than LOOPS_SHOWN clear the usual ones.
   */
  usualLoops: number;
  /** Share of the ground within GREEN_AROUND_RADIUS_M of the start that is green (0-1). */
  greenAround: number;
  /** Every candidate as scored (for the dev page and logs). */
  scored: ScoredLoop[];
  /** Candidates dropped because they repeat a loop already shown. */
  repeats: number;
  /** Why each candidate that wasn't picked was dropped, by seed (logs and the dev page). */
  dropped: { seed: number; reason: string; detail: string }[];
}

const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;

/** Hot day: green (shade, grass underfoot) counts half as much again as usual. */
export const HOT_WEIGHTS = { ...SCORE_WEIGHTS, green: SCORE_WEIGHTS.green * 1.5 };

/** The card's notes for a candidate (only the ones that apply). */
function notesFor(candidate: LoopCandidate, water: WaterStops | undefined): Partial<NotedLoop> {
  const notes: Partial<NotedLoop> = {};
  const livestock = candidate.livestockMeters ?? 0;
  if (livestock >= LIVESTOCK_NOTICE_M) notes.livestockM = Math.round(livestock);
  if (water) {
    notes.waterGapM = Math.round(water.gapM);
    notes.waterStops = water.stops;
  }
  if (candidate.modesIgnored) notes.modesIgnored = true;
  return notes;
}

export function rankLoops(input: RankInput): Ranked {
  const { start, area } = input;
  const dog = input.dog ?? EMPTY_DOG_DATA;
  const loopPins = dog.pins.filter(isLoopPin);
  // A mapped "no dogs" is kept out of the picks, not ranked down: nobody wants to be walked into it.
  // It is the mapper's word, not the law, and coverage is patchy: the card never says "banned".
  const noDogs: { seed: number; reason: string; detail: string }[] = [];
  const candidates = input.candidates.filter((c) => {
    if (dog.rules.length === 0 || !crossesDogNo(ruleExposure(c.coordinates as Line, dog.rules))) {
      return true;
    }
    noDogs.push({ seed: c.seed, reason: 'dog_no', detail: 'runs through a mapped no-dogs rule' });
    return false;
  });
  const greenAreas: AreaInput[] = [...area.green, ...dog.green];
  const green = prepareAreas(greenAreas);
  const estimator = new OffLeadEstimator(
    {
      green: greenAreas,
      roads: area.roads,
      coverage: area.coverage,
      dogParks: loopPins.filter((p) => p.type === 'dog_park').map((p) => [p.lng, p.lat]),
    },
    [start.lng, start.lat],
  );
  // Scoring asks for the estimate per (trimmed) candidate; keep it for the record.
  const offLead = new Map<number, OffLeadScore>();
  const estimateFor = (c: LoopCandidate) => {
    let o = offLead.get(c.seed);
    if (!o) {
      o = estimator.estimate(c.coordinates as Line);
      offLead.set(c.seed, o);
    }
    return o;
  };

  // Hot day: GraphHopper is asked for more green, but a round trip's shape is mostly its
  // waypoints (x 2.5 on green moved London loops by about one point, docs/evidence/T39), so the
  // phone also counts green for more when it picks from the Worker's 30.
  const hot = input.modes?.includes('hot') ?? false;
  const scored = scoreCandidates(candidates, {
    ...(hot ? { weights: HOT_WEIGHTS } : {}),
    targetMeters: input.targetMeters,
    green,
    recentTracks: input.recentTracks,
    isFavourite: favouriteMatcher(input.favouriteIds),
    offLeadEstimate: (c) => estimateFor(c).score,
    pinCount: (c) => pinsNearLine(c.coordinates as Line, loopPins).length,
  });
  const { kept: unlifted, repeats } = excludeShown(scored, input.shown);
  // Hot day: water about every 1.5 km lifts a loop (the gap is measured on the loop as routed).
  const waterPins = hot ? loopPins.filter((p) => p.type === 'water') : [];
  const water = new Map<number, WaterStops>();
  const kept = hot
    ? unlifted.map((s) => {
        const stops = waterStops(s.candidate.coordinates as Line, waterPins);
        water.set(s.candidate.seed, stops);
        return { ...s, score: { ...s.score, total: s.score.total + waterBonus(stops.gapM) } };
      })
    : unlifted;
  // Decision 70: where the ground round the start is barely green, so is the bar (never under 3%),
  // and loops up to 60% road may fill a gap; decision 86: then loops with more road (suburban
  // streets to the park), and loops up to 20% off the target length after every loop in the
  // window. Loops that clear the usual bars always come first (`loopTier`).
  const around = greenAround(green, start, GREEN_AROUND_RADIUS_M);
  const {
    picks,
    shortfall: picked,
    dropped,
  } = pickBest(kept, LOOPS_SHOWN, {
    minGreenShare: minGreenShareFor(input.targetMeters, around),
    maxRoadShare: STREET_FILL_MAX_ROAD_SHARE,
    fillTolerance: FILL_TOLERANCE,
  });

  // Nothing new because the router only had loops already shown: say so.
  let shortfall = picked;
  if (
    picked &&
    repeats.length > 0 &&
    (picked.reason === 'none_in_window' || picked.reason === 'too_few_in_window')
  ) {
    shortfall = { ...picked, reason: 'too_similar' };
  }

  const described = picks.map((pick) => {
    const line = startNearest(pick.candidate, start).candidate.coordinates as Line;
    return {
      pick,
      line,
      passed: placesPassed(line, area.places, area.green),
      direction: loopDirection(line, start),
    };
  });
  const names = nameLoops(described, strings.loops.naming);

  const loops = described.map(({ pick, line, passed }, i): NotedLoop => {
    const geometry = encodePolyline(line);
    // The loop's own length: starting it elsewhere does not change it.
    const distanceM = Math.round(pick.candidate.distanceMeters);
    const also = alsoPasses(passed, strings.loops.naming.join);
    return {
      id: candidateLoopId(pick.candidate),
      geometry,
      distanceM,
      estDurationSec: Math.round((distanceM / input.pace.metresPerMinute) * 60),
      greenShare: round(pick.metrics.greenShare, 3),
      offLead: estimateFor(pick.candidate),
      pins: pinsNearLine(line, loopPins),
      parksPassed: [...new Set(passed.flatMap((p) => (p.parkId ? [p.parkId] : [])))],
      ...(also.length > 0 ? { alsoPasses: also } : {}),
      autoName: names[i]!,
      seed: pick.candidate.seed,
      start: { lat: start.lat, lng: start.lng },
      createdAt: input.now,
      ...notesFor(pick.candidate, water.get(pick.candidate.seed)),
    };
  });

  return {
    loops,
    shortfall,
    usualLoops: picks.filter(clearsUsualBar).length,
    greenAround: around,
    scored,
    repeats: repeats.length,
    dropped: [
      ...noDogs,
      ...repeats.map((r) => ({
        seed: r.candidate.seed,
        reason: 'already_shown',
        detail: 'repeats a loop shown',
      })),
      ...dropped.map((d) => ({ seed: d.loop.candidate.seed, reason: d.reason, detail: d.detail })),
    ],
  };
}
