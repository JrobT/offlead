import { decodePolyline, type Line } from '@offlead/core';

const CACHE_SIZE = 12;
const cache = new Map<string, Line>();

/**
 * `Loop.geometry` decoded once (core's `decodePolyline`), so the map gets the same array back
 * for the same loop: it redraws when the `route` prop changes identity. A malformed geometry
 * gives an empty line, which the screen treats as "no route" instead of crashing.
 */
export function decodeLoopLine(geometry: string): Line {
  const hit = cache.get(geometry);
  if (hit) return hit;
  let line: Line;
  try {
    line = decodePolyline(geometry);
  } catch {
    line = [];
  }
  cache.set(geometry, line);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value as string);
  return line;
}
