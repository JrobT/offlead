// The route as an abstract line: trimmed for privacy, then fitted to its own
// bounding box. Nothing here knows where on Earth the route is once it is
// fitted, and no coordinates are drawn.
import type { Line, Position } from '@offlead/core';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Pt = [x: number, y: number];

/**
 * The first and last stretch of a walk usually leave and arrive at home, so
 * the shape of those stretches can give the place away. By default 200 m is
 * cut off each end of every card and sticker (the founder can loosen it).
 */
export const DEFAULT_PRIVACY_TRIM_METERS = 200;

const M_PER_DEG_LAT = 110_574;
const M_PER_DEG_LNG_EQUATOR = 111_320;

function stepMeters(a: Position, b: Position): number {
  const midLat = (((a[1] + b[1]) / 2) * Math.PI) / 180;
  const dx = (b[0] - a[0]) * Math.cos(midLat) * M_PER_DEG_LNG_EQUATOR;
  const dy = (b[1] - a[1]) * M_PER_DEG_LAT;
  return Math.hypot(dx, dy);
}

/** Length of the line in metres (flat-earth approximation, fine at walking scale). */
export function lineLengthM(line: Line): number {
  let total = 0;
  for (let i = 1; i < line.length; i++)
    total += stepMeters(line[i - 1] as Position, line[i] as Position);
  return total;
}

/** The point `distance` metres along the line, and the index of the segment it falls in. */
function pointAt(line: Line, cumulative: number[], distance: number): [Position, number] {
  let i = 1;
  while (i < line.length - 1 && (cumulative[i] as number) < distance) i++;
  const a = line[i - 1] as Position;
  const b = line[i] as Position;
  const segment = (cumulative[i] as number) - (cumulative[i - 1] as number);
  const t = segment > 0 ? (distance - (cumulative[i - 1] as number)) / segment : 0;
  return [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], i];
}

/**
 * Cuts `meters` off both ends of the line (interpolating the new end points).
 * A route shorter than four times `meters` is trimmed by a quarter of its
 * length at each end instead, so a short walk still draws its middle half.
 */
export function trimLine(line: Line, meters: number): Line {
  if (meters <= 0 || line.length < 2) return line;
  const cumulative = [0];
  for (let i = 1; i < line.length; i++) {
    cumulative.push(
      (cumulative[i - 1] as number) + stepMeters(line[i - 1] as Position, line[i] as Position),
    );
  }
  const total = cumulative[cumulative.length - 1] as number;
  if (total <= 0) return line;
  const cut = Math.min(meters, total / 4);
  const [start, startIndex] = pointAt(line, cumulative, cut);
  const [end, endIndex] = pointAt(line, cumulative, total - cut);
  return [start, ...line.slice(startIndex, endIndex), end];
}

/** Perpendicular distance from p to the segment a-b. */
function segmentDistance(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Ramer-Douglas-Peucker, iterative so long tracks cannot overflow the stack. */
export function simplify(points: Pt[], epsilon: number): Pt[] {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [lo, hi] = stack.pop() as [number, number];
    let worst = 0;
    let index = -1;
    for (let i = lo + 1; i < hi; i++) {
      const d = segmentDistance(points[i] as Pt, points[lo] as Pt, points[hi] as Pt);
      if (d > worst) {
        worst = d;
        index = i;
      }
    }
    if (index > -1 && worst > epsilon) {
      keep[index] = 1;
      stack.push([lo, index], [index, hi]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

/**
 * Projects the line to flat x/y (longitude scaled by cos(latitude) so the
 * shape is not stretched), scales it to fit `rect` with `inset` clear on every
 * side, and centres it. Only the line's own bounding box is used.
 */
export function fitLine(line: Line, rect: Rect, inset = 0): Pt[] {
  if (line.length === 0) return [];
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of line) {
    minLng = Math.min(minLng, lng);
    maxLng = Math.max(maxLng, lng);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  const kx = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const bw = (maxLng - minLng) * kx;
  const bh = maxLat - minLat;
  const availW = Math.max(1, rect.w - 2 * inset);
  const availH = Math.max(1, rect.h - 2 * inset);
  const scale = Math.min(bw > 0 ? availW / bw : Infinity, bh > 0 ? availH / bh : Infinity);
  const centreX = rect.x + rect.w / 2;
  const centreY = rect.y + rect.h / 2;
  if (!Number.isFinite(scale)) return [[centreX, centreY]];
  const offsetX = centreX - (bw * scale) / 2;
  const offsetY = centreY - (bh * scale) / 2;
  const pts: Pt[] = line.map(([lng, lat]) => [
    offsetX + (lng - minLng) * kx * scale,
    offsetY + (maxLat - lat) * scale,
  ]);
  return simplify(pts, 0.6);
}

/** What is actually drawn: the privacy trim, then the fit. */
export function routePolyline(line: Line, rect: Rect, inset: number, trimMeters: number): Pt[] {
  return fitLine(trimLine(line, trimMeters), rect, inset);
}
