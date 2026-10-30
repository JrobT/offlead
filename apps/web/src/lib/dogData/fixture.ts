// Test support: tiny pins (with dog rules) and green PMTiles archives built in memory from a few
// features, so unit and e2e tests read dog data without the real extract, the
// pipeline or (above all) the real R2 bucket. Never imported by app code.
import {
  lngLatToTile,
  tilesForBbox,
  type DogPinType,
  type DogRuleKind,
  type Position,
  type TileId,
} from '@offlead/core';
import { encodeMvtTile, type MvtFeature } from '@offlead/core/mvt';
import { gzipSync } from 'node:zlib';
import { buildPmtiles } from '../map/pmtiles-fixture';

export interface PinSpec {
  id: string;
  type: DogPinType | 'bin';
  at: Position;
  name?: string;
}

/** A dog rule (`dog=no`, `dog=leashed`, `dog:conditional`) as the pipeline's `rules` layer has it. */
export interface RuleSpec {
  id: string;
  rule: DogRuleKind;
  /** A closed ring of [lng, lat] (an area), or a line of at least two positions (a way). */
  shape: { ring: Position[] } | { line: Position[] };
  cond?: string;
  name?: string;
}

export interface GreenSpec {
  parkId: string;
  kind: string;
  /** A closed ring of [lng, lat]. */
  ring: Position[];
  source?: 'osm' | 'os';
  name?: string;
}

/** A PMTiles archive always has a tile; an empty fixture gets one empty tile far from everything. */
const EMPTY_TILE = { z: 14, x: 0, y: 0 };
function archive(tiles: { z: number; x: number; y: number; data: Uint8Array }[]): Uint8Array {
  return buildPmtiles(
    tiles.length > 0 ? tiles : [{ ...EMPTY_TILE, data: gzipSync(encodeMvtTile(EMPTY_TILE, {})) }],
  );
}

/** The pipeline's pins archive holds z12 to z14 (the map draws pins from z13); dog data reads z14. */
const PIN_ZOOMS = [12, 13, 14] as const;

/**
 * A pins archive (z12 to z14 like the real one, gzip MVT, layers `pins` and `rules`). Pins are in
 * every zoom, so the map draws them wherever the camera settles; rules only at z14, where dog
 * data reads them. Like tippecanoe's tiles, every tile a rule touches holds it (unclipped: tiles
 * may carry coordinates outside their extent).
 */
export function buildPinsArchive(
  pins: readonly PinSpec[],
  rules: readonly RuleSpec[] = [],
): Uint8Array {
  const byTile = new Map<string, { tile: TileId; pins: MvtFeature[]; rules: MvtFeature[] }>();
  const entry = (tile: TileId) => {
    const key = `${tile.z}/${tile.x}/${tile.y}`;
    const found = byTile.get(key) ?? { tile, pins: [], rules: [] };
    byTile.set(key, found);
    return found;
  };
  for (const p of pins) {
    const [lng, lat] = p.at;
    for (const z of PIN_ZOOMS) {
      entry(lngLatToTile(lng, lat, z)).pins.push({
        geometry: { type: 'Point', coordinates: p.at },
        properties: {
          id: p.id,
          type: p.type,
          source: 'osm',
          ...(p.name ? { name: p.name } : {}),
        },
      });
    }
  }
  for (const r of rules) {
    const points = 'ring' in r.shape ? r.shape.ring : r.shape.line;
    const lngs = points.map((p) => p[0]);
    const lats = points.map((p) => p[1]);
    const feature: MvtFeature = {
      geometry:
        'ring' in r.shape
          ? { type: 'Polygon', coordinates: [r.shape.ring] }
          : { type: 'LineString', coordinates: r.shape.line },
      properties: {
        id: r.id,
        rule: r.rule,
        ...(r.cond ? { cond: r.cond } : {}),
        ...(r.name ? { name: r.name } : {}),
      },
    };
    for (const tile of tilesForBbox(
      [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)],
      14,
    )) {
      entry(tile).rules.push(feature);
    }
  }
  return archive(
    [...byTile.values()].map(({ tile, pins: pinFeatures, rules: ruleFeatures }) => ({
      ...tile,
      data: gzipSync(encodeMvtTile(tile, { pins: pinFeatures, rules: ruleFeatures })),
    })),
  );
}

/**
 * A green archive (z14, gzip MVT, layer `green`). Like tippecanoe's tiles, every tile a
 * polygon touches holds it (unclipped: tiles may carry coordinates outside their extent).
 */
export function buildGreenArchive(green: readonly GreenSpec[]): Uint8Array {
  const byTile = new Map<string, { tile: TileId; features: MvtFeature[] }>();
  for (const g of green) {
    const lngs = g.ring.map((p) => p[0]);
    const lats = g.ring.map((p) => p[1]);
    const ids = tilesForBbox(
      [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)],
      14,
    );
    const feature: MvtFeature = {
      geometry: { type: 'Polygon', coordinates: [g.ring] },
      properties: {
        park_id: g.parkId,
        kind: g.kind,
        source: g.source ?? 'osm',
        ...(g.name ? { name: g.name } : {}),
      },
    };
    for (const tile of ids) {
      const key = `${tile.x}/${tile.y}`;
      const entry = byTile.get(key) ?? { tile, features: [] };
      entry.features.push(feature);
      byTile.set(key, entry);
    }
  }
  return archive(
    [...byTile.values()].map(({ tile, features }) => ({
      ...tile,
      data: gzipSync(encodeMvtTile(tile, { green: features })),
    })),
  );
}

/** The pipeline's access archive holds one zoom, z11 (pipeline/lib/access-build.ts). */
const ACCESS_ZOOM = 11;

/**
 * An open access land archive like the pipeline's (z11 only, gzip MVT, layer `access`, polygons
 * with no properties). Every tile a polygon touches holds it, unclipped.
 */
export function buildAccessArchive(land: readonly { ring: Position[] }[]): Uint8Array {
  const byTile = new Map<string, { tile: TileId; features: MvtFeature[] }>();
  for (const { ring } of land) {
    const lngs = ring.map((p) => p[0]);
    const lats = ring.map((p) => p[1]);
    const feature: MvtFeature = { geometry: { type: 'Polygon', coordinates: [ring] } };
    for (const tile of tilesForBbox(
      [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)],
      ACCESS_ZOOM,
    )) {
      const key = `${tile.x}/${tile.y}`;
      const entry = byTile.get(key) ?? { tile, features: [] };
      entry.features.push(feature);
      byTile.set(key, entry);
    }
  }
  return archive(
    [...byTile.values()].map(({ tile, features }) => ({
      ...tile,
      data: gzipSync(encodeMvtTile(tile, { access: features })),
    })),
  );
}

/** An HTTP response for a (possibly ranged) request of an archive, as a static file server would send it. */
export function rangeResponse(
  archive: Uint8Array,
  range: string | null | undefined,
): { status: number; headers: Record<string, string>; body: Uint8Array } {
  const match = range?.match(/bytes=(\d+)-(\d*)/);
  if (!match) return { status: 200, headers: { 'accept-ranges': 'bytes' }, body: archive };
  const start = Number(match[1]);
  const end = Math.min(match[2] ? Number(match[2]) : archive.length - 1, archive.length - 1);
  return {
    status: 206,
    headers: {
      'content-range': `bytes ${start}-${end}/${archive.length}`,
      'accept-ranges': 'bytes',
    },
    body: archive.subarray(start, end + 1),
  };
}
