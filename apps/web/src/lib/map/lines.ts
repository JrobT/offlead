import { lineLengthMeters, distanceMeters, type Line, type Position } from '@offlead/core';
import type { Feature, FeatureCollection, LineString, MultiLineString } from 'geojson';

/** Anything a screen might hand the map as "a line". */
export type LineInput =
  | Line
  | LineString
  | MultiLineString
  | Feature<LineString | MultiLineString>
  | FeatureCollection<LineString | MultiLineString>;

/** `[[west, south], [east, north]]`. */
export type Bounds = [[number, number], [number, number]];

/** Flattens any supported input to one line of `[lng, lat]` positions. */
export function toLine(input: LineInput): Line {
  if (Array.isArray(input)) return input;
  switch (input.type) {
    case 'LineString':
      return input.coordinates as Line;
    case 'MultiLineString':
      return input.coordinates.flat() as Line;
    case 'Feature':
      return toLine(input.geometry);
    case 'FeatureCollection':
      return input.features.flatMap((f) => toLine(f));
  }
}

export function lineBounds(line: Line): Bounds | null {
  const first = line[0];
  if (!first) return null;
  let [west, south] = first;
  let [east, north] = first;
  for (const [lng, lat] of line) {
    if (lng < west) west = lng;
    if (lng > east) east = lng;
    if (lat < south) south = lat;
    if (lat > north) north = lat;
  }
  return [
    [west, south],
    [east, north],
  ];
}

export function lineFeature(line: Line): Feature<LineString> {
  return { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } };
}

export { lineLengthMeters };

/** Start of the route, and its end when that is a different place (a loop ends where it began). */
export const END_MARKER_MIN_GAP_M = 25;

export function routeEnds(line: Line): { start: Position; end: Position | null } | null {
  const start = line[0];
  const end = line[line.length - 1];
  if (!start || !end) return null;
  return { start, end: distanceMeters(start, end) > END_MARKER_MIN_GAP_M ? end : null };
}

/** The point a fraction (0–1) of the way along a line, by distance (for the dev page's walker). */
export function pointAtFraction(line: Line, fraction: number): Position | null {
  const first = line[0];
  if (!first) return null;
  const total = lineLengthMeters(line);
  let remaining = Math.min(1, Math.max(0, fraction)) * total;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1] as Position;
    const b = line[i] as Position;
    const leg = distanceMeters(a, b);
    if (remaining <= leg && leg > 0) {
      const t = remaining / leg;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    remaining -= leg;
  }
  return line[line.length - 1] ?? first;
}
