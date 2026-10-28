import bboxOf from '@turf/bbox';
import pointOnFeature from '@turf/point-on-feature';
import { ParkIdSchema } from '@offlead/core';
import type { Feature, Geometry, MultiPolygon, Polygon } from 'geojson';

/** [minLng, minLat, maxLng, maxLat]. */
export type Bbox = readonly [number, number, number, number];

export interface ParkRow {
  parkId: string;
  lat: number;
  lng: number;
  name: string | null;
}

/** 5 decimals is about 1 m: far finer than anything a report needs. */
const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

/** A string as a SQLite literal. Control characters (newlines included) are dropped first. */
export function sqlString(value: string): string {
  // eslint-disable-next-line no-control-regex -- the point is to remove them
  return `'${value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/'/g, "''")}'`;
}

/**
 * One feature of the green-spaces build (`green.geojsonseq`: properties
 * `park_id`, `name`, `kind`, `source`) as a `parks` row, or null when it has no
 * valid park id, no polygon, or lies outside `bbox`.
 *
 * The position is a point inside the park: `point-on-feature` returns the
 * centroid when that falls inside the polygon, and the nearest interior point
 * otherwise (a ring-shaped common's centroid is in the middle of nowhere).
 */
export function parkRowFor(
  feature: Feature<Geometry, Record<string, unknown> | null>,
  bbox?: Bbox,
): ParkRow | null {
  const props = feature.properties ?? {};
  const parkId = props['park_id'];
  if (typeof parkId !== 'string' || !ParkIdSchema.safeParse(parkId).success) return null;
  if (feature.geometry.type !== 'Polygon' && feature.geometry.type !== 'MultiPolygon') return null;
  const polygon = feature as Feature<Polygon | MultiPolygon>;
  if (bbox) {
    const [minLng, minLat, maxLng, maxLat] = bboxOf(polygon);
    // Skip parks whose bounding box does not touch the area at all (cheap, before the centroid).
    if (maxLng < bbox[0] || minLng > bbox[2] || maxLat < bbox[1] || minLat > bbox[3]) return null;
  }
  const point = pointOnFeature(polygon).geometry.coordinates;
  const [lng, lat] = [round5(point[0]!), round5(point[1]!)];
  if (bbox && (lng < bbox[0] || lng > bbox[2] || lat < bbox[1] || lat > bbox[3])) return null;
  const name =
    typeof props['name'] === 'string' && props['name'].trim() ? props['name'].trim() : null;
  return { parkId, lat, lng, name };
}

/** One INSERT per park. `OR REPLACE`, so re-running an export refreshes rows in place. */
export function insertSql(row: ParkRow): string {
  return (
    `INSERT OR REPLACE INTO parks (park_id, lat, lng, name) VALUES ` +
    `(${sqlString(row.parkId)}, ${row.lat}, ${row.lng}, ${row.name === null ? 'NULL' : sqlString(row.name)});`
  );
}

/** Parses one line of a GeoJSON text sequence; null for blank or broken lines. */
export function parseFeatureLine(line: string): Feature<Geometry, Record<string, unknown>> | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as Feature<Geometry, Record<string, unknown>>;
    return parsed.type === 'Feature' ? parsed : null;
  } catch {
    return null;
  }
}

/** `minLng,minLat,maxLng,maxLat` from the command line. */
export function parseBbox(raw: string): Bbox {
  const nums = raw.split(',').map(Number);
  const [minLng, minLat, maxLng, maxLat] = nums;
  if (
    nums.length !== 4 ||
    nums.some((n) => !Number.isFinite(n)) ||
    minLng! >= maxLng! ||
    minLat! >= maxLat!
  ) {
    throw new Error(`--bbox must be minLng,minLat,maxLng,maxLat (got "${raw}")`);
  }
  return [minLng!, minLat!, maxLng!, maxLat!];
}
