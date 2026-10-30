// A minimal Mapbox Vector Tile writer: points, lines and polygons with string,
// number and boolean properties. For fixtures and tests (a tiny PMTiles of dog
// pins and green polygons, with no 2 GB extract and no real bucket), not for
// the app's own data path, which only reads tiles.
import { PbfWriter } from 'pbf';
import type { Position } from './geo';
import type { TileId } from './tiles';

export type MvtProperties = Record<string, string | number | boolean>;

export interface MvtFeature {
  /** A point, a line, or a polygon (rings of [lng, lat], outer first). */
  geometry:
    | { type: 'Point'; coordinates: Position }
    | { type: 'LineString'; coordinates: Position[] }
    | { type: 'Polygon'; coordinates: Position[][] };
  properties?: MvtProperties;
  id?: number;
}

export const MVT_EXTENT = 4096;

const TYPE_POINT = 1;
const TYPE_LINE = 2;
const TYPE_POLYGON = 3;

/** [lng, lat] to integer tile coordinates (extent MVT_EXTENT, y down), unclamped. */
function toTile(tile: TileId, [lng, lat]: Position): [number, number] {
  const n = 2 ** tile.z;
  const x = ((lng + 180) / 360) * n;
  const sin = Math.sin((lat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * n;
  return [Math.round((x - tile.x) * MVT_EXTENT), Math.round((y - tile.y) * MVT_EXTENT)];
}

const zigzag = (v: number) => (v << 1) ^ (v >> 31);

function ringArea(points: [number, number][]): number {
  let s = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    s += points[j]![0] * points[i]![1] - points[i]![0] * points[j]![1];
  }
  return s / 2;
}

function pointGeometry(tile: TileId, p: Position): number[] {
  const [x, y] = toTile(tile, p);
  return [(1 & 7) | (1 << 3), zigzag(x), zigzag(y)];
}

function lineGeometry(tile: TileId, line: Position[]): number[] {
  const points = line.map((p) => toTile(tile, p));
  const out: number[] = [(1 & 7) | (1 << 3), zigzag(points[0]![0]), zigzag(points[0]![1])];
  out.push((2 & 7) | ((points.length - 1) << 3));
  for (let i = 1; i < points.length; i++) {
    out.push(zigzag(points[i]![0] - points[i - 1]![0]), zigzag(points[i]![1] - points[i - 1]![1]));
  }
  return out;
}

function polygonGeometry(tile: TileId, rings: Position[][]): number[] {
  const out: number[] = [];
  let cx = 0;
  let cy = 0;
  rings.forEach((ring, index) => {
    // The ring is closed in GeoJSON; the tile format closes it with a command.
    let points = ring.map((p) => toTile(tile, p));
    if (
      points.length > 1 &&
      points[0]![0] === points.at(-1)![0] &&
      points[0]![1] === points.at(-1)![1]
    ) {
      points = points.slice(0, -1);
    }
    // Outer rings run one way in tile space (positive area), holes the other.
    const positive = ringArea(points) > 0;
    if (positive !== (index === 0)) points = points.reverse();
    out.push((1 & 7) | (1 << 3), zigzag(points[0]![0] - cx), zigzag(points[0]![1] - cy));
    cx = points[0]![0];
    cy = points[0]![1];
    out.push((2 & 7) | ((points.length - 1) << 3));
    for (const [x, y] of points.slice(1)) {
      out.push(zigzag(x - cx), zigzag(y - cy));
      cx = x;
      cy = y;
    }
    out.push((7 & 7) | (1 << 3));
  });
  return out;
}

/** One vector tile (uncompressed) holding the given layers, features in [lng, lat]. */
export function encodeMvtTile(tile: TileId, layers: Record<string, MvtFeature[]>): Uint8Array {
  const pbf = new PbfWriter();
  for (const [name, features] of Object.entries(layers)) {
    pbf.writeMessage(
      3,
      () => {
        pbf.writeVarintField(15, 2);
        pbf.writeStringField(1, name);
        const keys: string[] = [];
        const values: (string | number | boolean)[] = [];
        const tagsOf = (properties: MvtProperties) => {
          const tags: number[] = [];
          for (const [key, value] of Object.entries(properties)) {
            let k = keys.indexOf(key);
            if (k < 0) k = keys.push(key) - 1;
            let v = values.findIndex((x) => x === value);
            if (v < 0) v = values.push(value) - 1;
            tags.push(k, v);
          }
          return tags;
        };
        const encoded = features.map((feature) => {
          const g = feature.geometry;
          return {
            id: feature.id,
            tags: tagsOf(feature.properties ?? {}),
            type:
              g.type === 'Point' ? TYPE_POINT : g.type === 'LineString' ? TYPE_LINE : TYPE_POLYGON,
            geometry:
              g.type === 'Point'
                ? pointGeometry(tile, g.coordinates)
                : g.type === 'LineString'
                  ? lineGeometry(tile, g.coordinates)
                  : polygonGeometry(tile, g.coordinates),
          };
        });
        for (const f of encoded) {
          pbf.writeMessage(
            2,
            () => {
              if (f.id !== undefined) pbf.writeVarintField(1, f.id);
              pbf.writePackedVarint(2, f.tags);
              pbf.writeVarintField(3, f.type);
              pbf.writePackedVarint(4, f.geometry);
            },
            null,
          );
        }
        for (const key of keys) pbf.writeStringField(3, key);
        for (const value of values) {
          pbf.writeMessage(
            4,
            () => {
              if (typeof value === 'string') pbf.writeStringField(1, value);
              else if (typeof value === 'boolean') pbf.writeBooleanField(7, value);
              else if (Number.isInteger(value)) pbf.writeSVarintField(6, value);
              else pbf.writeDoubleField(3, value);
            },
            null,
          );
        }
        pbf.writeVarintField(5, MVT_EXTENT);
      },
      null,
    );
  }
  return pbf.finish();
}
