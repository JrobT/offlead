// Test support: tiny pins and green PMTiles archives built in memory from a few
// features, so unit and e2e tests read dog data without the real extract, the
// pipeline or (above all) the real R2 bucket. Never imported by app code.
import { lngLatToTile, tilesForBbox, type Position, type TileId } from '@offlead/core';
import { encodeMvtTile, type MvtFeature } from '@offlead/core/mvt';
import { gzipSync } from 'node:zlib';
import { buildPmtiles } from '../map/pmtiles-fixture';

export interface PinSpec {
  id: string;
  type: 'water' | 'dog_bin' | 'dog_park' | 'dog_pub' | 'bin';
  at: Position;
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

function group<T>(
  items: readonly T[],
  at: (item: T) => Position,
): Map<string, { tile: TileId; items: T[] }> {
  const tiles = new Map<string, { tile: TileId; items: T[] }>();
  for (const item of items) {
    const [lng, lat] = at(item);
    const tile = lngLatToTile(lng, lat, 14);
    const key = `${tile.x}/${tile.y}`;
    const entry = tiles.get(key) ?? { tile, items: [] };
    entry.items.push(item);
    tiles.set(key, entry);
  }
  return tiles;
}

/** A PMTiles archive always has a tile; an empty fixture gets one empty tile far from everything. */
const EMPTY_TILE = { z: 14, x: 0, y: 0 };
function archive(tiles: { z: number; x: number; y: number; data: Uint8Array }[]): Uint8Array {
  return buildPmtiles(
    tiles.length > 0 ? tiles : [{ ...EMPTY_TILE, data: gzipSync(encodeMvtTile(EMPTY_TILE, {})) }],
  );
}

/** A pins archive (z14, gzip MVT, layer `pins`). */
export function buildPinsArchive(pins: readonly PinSpec[]): Uint8Array {
  const tiles = [...group(pins, (p) => p.at).values()].map(({ tile, items }) => {
    const features: MvtFeature[] = items.map((p) => ({
      geometry: { type: 'Point', coordinates: p.at },
      properties: {
        id: p.id,
        type: p.type,
        source: 'osm',
        ...(p.name ? { name: p.name } : {}),
      },
    }));
    return { ...tile, data: gzipSync(encodeMvtTile(tile, { pins: features })) };
  });
  return archive(tiles);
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
