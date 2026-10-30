// "Where is the nearest bin?" (plan §3, free additions). Answered on the phone from the pins
// archive's tiles (the same ones the map draws): nothing is sent anywhere.
//
// `pinsFromTile` (dogData.ts) leaves plain bins out, as they are noise on the map, so this file
// decodes the bin pins itself. The nearest `dog_bin` wins; only when the area holds none does the
// nearest plain `bin` stand in.
import type { Position } from './geo';
import { distanceMeters } from './geometry';
import { bearingDegrees } from './routeLine';
import { decodeTileLayers, tileKey, type TileId } from './tiles';
import type { Pin } from './walk';

/** The bin pin types, best first. */
export const BIN_PIN_TYPES = ['dog_bin', 'bin'] as const;
export type BinPinType = (typeof BIN_PIN_TYPES)[number];

function isBinType(value: unknown): value is BinPinType {
  return (BIN_PIN_TYPES as readonly unknown[]).includes(value);
}

/** The bin pins (dog bins and plain bins) of one pins tile (layer `pins`). */
export function binsFromTile(data: ArrayBuffer | Uint8Array, tile: TileId): Pin[] {
  const { pins } = decodeTileLayers(data, tile, ['pins']);
  const out: Pin[] = [];
  for (const feature of pins ?? []) {
    const p = (feature.properties ?? {}) as Record<string, unknown>;
    if (feature.geometry.type !== 'Point' || !isBinType(p.type)) continue;
    const [lng, lat] = feature.geometry.coordinates as Position;
    const id = typeof p.id === 'string' && p.id ? p.id : `${tileKey(tile)}#${out.length}`;
    const pin: Pin = { id, type: p.type, lat, lng };
    if (typeof p.name === 'string' && p.name.trim()) pin.name = p.name.trim();
    out.push(pin);
  }
  return out;
}

export interface NearestBin {
  pin: Pin;
  /** Straight-line distance from the walker, in metres. */
  distanceM: number;
  /** Degrees clockwise from north, from the walker to the bin. */
  bearing: number;
  /** A dog bin (true) or a plain bin standing in because no dog bin is mapped nearby (false). */
  dogBin: boolean;
}

function closest(from: Position, pins: readonly Pin[]): { pin: Pin; distanceM: number } | null {
  let best: { pin: Pin; distanceM: number } | null = null;
  for (const pin of pins) {
    const distanceM = distanceMeters(from, [pin.lng, pin.lat]);
    if (!best || distanceM < best.distanceM) best = { pin, distanceM };
  }
  return best;
}

/** The nearest dog bin, else the nearest plain bin, among `pins`; null when there is neither. */
export function nearestBin(from: Position, pins: readonly Pin[]): NearestBin | null {
  const dog = closest(
    from,
    pins.filter((p) => p.type === 'dog_bin'),
  );
  const found =
    dog ??
    closest(
      from,
      pins.filter((p) => p.type === 'bin'),
    );
  if (!found) return null;
  return {
    ...found,
    bearing: bearingDegrees(from, [found.pin.lng, found.pin.lat]),
    dogBin: found.pin.type === 'dog_bin',
  };
}

const COMPASS = [
  'north',
  'north-east',
  'east',
  'south-east',
  'south',
  'south-west',
  'west',
  'north-west',
] as const;

/** The compass point for a bearing in degrees: "north-east". */
export function compassPoint(bearing: number): (typeof COMPASS)[number] {
  const i = Math.round((((bearing % 360) + 360) % 360) / 45) % 8;
  return COMPASS[i]!;
}

/**
 * Where OpenStreetMap's editor opens at a place (zoom 19), so a person can add a missing bin or
 * tap. The place is rounded to 4 decimals (about 11 m): enough to land on the right bit of
 * pavement, no more than the link needs to say.
 */
export function osmEditUrl(lat: number, lng: number): string {
  const at = (n: number) => (Math.round(n * 1e4) / 1e4).toFixed(4);
  return `https://www.openstreetmap.org/edit?editor=id#map=19/${at(lat)}/${at(lng)}`;
}
