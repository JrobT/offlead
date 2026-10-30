// My places (plan §3): private pins a walker drops on the map ("good bin", "gate sticks").
// They live only in the phone's database; nothing here talks to a server. This module is the
// pure part: the shape, the label rules and which places belong in which GPX export.
import type { Line } from './geo';

/** A private pin. `label` is the walker's own words, at most `PLACE_LABEL_MAX` characters. */
export interface Place {
  id: string; // UUIDv7
  lat: number;
  lng: number;
  label: string;
  /** Epoch milliseconds. */
  createdAt: number;
}

/** Longest label we keep, in characters (a pin is a few words, not a note). */
export const PLACE_LABEL_MAX = 60;
/** The most places one phone keeps: a year of use is a few dozen, so this is a ceiling, not a target. */
export const MAX_PLACES = 500;
/**
 * A place goes into a single walk's GPX file when the walk passes within this many metres of it
 * (a bin or a gate is "on the way" at that distance; a file about one walk never carries a pin
 * from the other side of town).
 */
export const PLACE_EXPORT_RADIUS_M = 150;

/** Metres in one degree of latitude (WGS84 mean), enough for a distance this small. */
const METRES_PER_DEGREE = 111_320;
const RAD = Math.PI / 180;

/**
 * The label as it is kept: whitespace (tabs, line breaks, runs of spaces) collapsed to single
 * spaces, trimmed, and cut at `PLACE_LABEL_MAX` characters without splitting an emoji. Empty
 * when nothing is left, which is not a label.
 */
export function cleanPlaceLabel(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  const chars = Array.from(collapsed);
  return chars.length > PLACE_LABEL_MAX
    ? chars.slice(0, PLACE_LABEL_MAX).join('').trim()
    : collapsed;
}

/** True for a place whose position and label can be drawn and written to a file. */
export function isValidPlace(place: Pick<Place, 'lat' | 'lng' | 'label'>): boolean {
  return (
    Number.isFinite(place.lat) &&
    Number.isFinite(place.lng) &&
    Math.abs(place.lat) <= 90 &&
    Math.abs(place.lng) <= 180 &&
    cleanPlaceLabel(place.label).length > 0
  );
}

/**
 * The places within `radiusMeters` of the line (default `PLACE_EXPORT_RADIUS_M`), in the order
 * given: the ones a single walk's file carries. A place beside a long walk is one place however
 * many times the walk passes it. An empty line has no places near it.
 */
export function placesNearLine<T extends Pick<Place, 'lat' | 'lng'>>(
  line: Line,
  places: readonly T[],
  radiusMeters: number = PLACE_EXPORT_RADIUS_M,
): T[] {
  if (line.length === 0 || places.length === 0) return [];
  const first = line[0]!;
  const ky = METRES_PER_DEGREE;
  const kx = METRES_PER_DEGREE * Math.cos(first[1] * RAD);
  const xs = line.map((p) => (p[0] - first[0]) * kx);
  const ys = line.map((p) => (p[1] - first[1]) * ky);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < xs.length; i++) {
    minX = Math.min(minX, xs[i]!);
    maxX = Math.max(maxX, xs[i]!);
    minY = Math.min(minY, ys[i]!);
    maxY = Math.max(maxY, ys[i]!);
  }
  minX -= radiusMeters;
  maxX += radiusMeters;
  minY -= radiusMeters;
  maxY += radiusMeters;
  const r2 = radiusMeters * radiusMeters;
  return places.filter((place) => {
    const px = (place.lng - first[0]) * kx;
    const py = (place.lat - first[1]) * ky;
    if (px < minX || px > maxX || py < minY || py > maxY) return false;
    if (xs.length === 1) return (px - xs[0]!) ** 2 + (py - ys[0]!) ** 2 <= r2;
    for (let i = 0; i + 1 < xs.length; i++) {
      const ax = xs[i]!;
      const ay = ys[i]!;
      const dx = xs[i + 1]! - ax;
      const dy = ys[i + 1]! - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
      const ex = ax + dx * t - px;
      const ey = ay + dy * t - py;
      if (ex * ex + ey * ey <= r2) return true;
    }
    return false;
  });
}
