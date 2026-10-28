// T5: checks a real walk exported from the spike (no fed route to compare).
//
//   node apps/web/scripts/record-spike/walk-stats.mjs <walk.geojson> [planned-length-m]
//
// Without a planned length it uses `loopDistanceM` from the export, if any.
//
// Prints points, duration, distance (filtered and raw), the longest gap
// between fixes, every gap over 30 s, and, given the planned route length,
// the distance error against the ±5% limit.
import { readFileSync } from 'node:fs';
import { lineLengthM } from './route.mjs';

const [file, plannedArg] = process.argv.slice(2);
if (!file) {
  console.error('usage: walk-stats.mjs <walk.geojson> [planned-length-m]');
  process.exit(2);
}
const feature = JSON.parse(readFileSync(file, 'utf8')).features[0];
const { times, accuracy, distanceM } = feature.properties;
const coords = feature.geometry.coordinates;
const gaps = [];
let maxGap = 0;
for (let i = 1; i < times.length; i++) {
  const ms = times[i] - times[i - 1];
  maxGap = Math.max(maxGap, ms);
  if (ms > 30_000) gaps.push({ at: new Date(times[i - 1]).toISOString(), seconds: ms / 1000 });
}
const sortedAcc = [...accuracy].sort((a, b) => a - b);
// T14: the harness export carries the loop's length when the walk came from a loop.
const planned = plannedArg ? Number(plannedArg) : feature.properties.loopDistanceM;
const stats = {
  points: coords.length,
  start: new Date(times[0]).toISOString(),
  end: new Date(times.at(-1)).toISOString(),
  minutes: Math.round((times.at(-1) - times[0]) / 6000) / 10,
  distanceM,
  rawDistanceM: Math.round(lineLengthM(coords)),
  medianAccuracyM: sortedAcc[Math.floor(sortedAcc.length / 2)],
  longestGapS: maxGap / 1000,
  gapsOver30s: gaps,
  maxDeliveryGapS:
    feature.properties.maxDeliveryGapMs === undefined
      ? null
      : feature.properties.maxDeliveryGapMs / 1000,
  ...(planned
    ? {
        plannedM: planned,
        distanceErrorPct: Math.round(((distanceM - planned) / planned) * 1000) / 10,
        distanceWithin5pct: Math.abs(distanceM - planned) <= planned * 0.05,
      }
    : {}),
  noGapOver30s: gaps.length === 0,
};
console.log(JSON.stringify(stats, null, 2));
