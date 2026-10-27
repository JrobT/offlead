// A made-up walk around a London common, for the dev page, tests and evidence.
// The loop is generated from a smooth closed curve, so no real recording (and
// nothing personal) is involved.
import type { Line } from '@offlead/core';
import type { ShareCardData } from '../shareTypes';

const CENTRE_LAT = 51.4638;
const CENTRE_LNG = -0.1502;

/** A lopsided, bean-shaped loop of roughly 3 km. */
function londonLoop(): Line {
  const points: Line = [];
  const steps = 160;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const r =
      1 + 0.22 * Math.sin(2 * t + 0.6) + 0.1 * Math.sin(3 * t + 1.9) + 0.04 * Math.sin(7 * t);
    // About 0.6 km north-south and 0.95 km east-west either side of the centre.
    const lat = CENTRE_LAT + 0.0054 * r * Math.sin(t) * (1 + 0.15 * Math.cos(t));
    const lng = CENTRE_LNG + 0.0138 * r * Math.cos(t);
    points.push([lng, lat]);
  }
  return points;
}

export const londonWalk: ShareCardData = {
  // 27 October 2026, 08:12 UTC.
  startedAt: Date.UTC(2026, 9, 27, 8, 12),
  durationSec: 41 * 60 + 7,
  distanceM: 2912,
  stepsEst: 4512,
  greenShare: 0.62,
  line: londonLoop(),
};

/** A walk over an hour, to check the hours layout of the time. */
export const longLondonWalk: ShareCardData = {
  ...londonWalk,
  durationSec: 72 * 60 + 30,
  distanceM: 6240,
  stepsEst: 8130,
  greenShare: 0.81,
};
