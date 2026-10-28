import type { PinType } from '@offlead/core';

export type Tags = Record<string, string | undefined>;

/** OSM multi-values are `;`-separated, e.g. `waste=dog_excrement;trash`. */
export const hasValue = (v: string | undefined, want: string) =>
  !!v && v.split(';').some((x) => x.trim() === want);

/** The one place OSM tags become a `PinType`. Returns null for non-pins. */
export function pinTypeFor(tags: Tags): PinType | null {
  if (tags.amenity === 'drinking_water') return 'water';
  if (tags.amenity === 'waste_basket') {
    return hasValue(tags.waste, 'dog_excrement') || hasValue(tags.vending, 'excrement_bags')
      ? 'dog_bin'
      : 'bin';
  }
  if (tags.leisure === 'dog_park') return 'dog_park';
  if (tags.amenity === 'pub' && hasValue(tags.dog, 'yes')) return 'dog_pub';
  return null;
}

/**
 * Green kinds an OS Open Greenspace site may be aliased to. Never grass,
 * wood or forest: those are often big containers around a real park.
 */
export const ALIAS_KINDS: ReadonlySet<string> = new Set([
  'park',
  'common',
  'dog_park',
  'recreation_ground',
  'nature_reserve',
]);

export type GreenKind =
  | 'park'
  | 'dog_park'
  | 'grass'
  | 'recreation_ground'
  | 'wood'
  | 'forest'
  | 'common'
  | 'nature_reserve'
  | 'garden';

/**
 * A public garden is smaller than a park, so tiny planters and front lawns
 * must not count: below this area (m2) a `leisure=garden` is dropped. The
 * check needs the geometry, so build.ts applies it (see `gardenBigEnough`).
 */
export const MIN_GARDEN_AREA_M2 = 400;

export const gardenBigEnough = (areaM2: number): boolean => areaM2 >= MIN_GARDEN_AREA_M2;

/**
 * Whether a `leisure=garden` is one a walker may pass through. Most mapped
 * gardens are private: drop `access=private|no`, `garden:type=residential|
 * private`, and gardens that belong to a building or to residential land.
 */
export function isPublicGarden(tags: Tags): boolean {
  if (tags.leisure !== 'garden') return false;
  if (['private', 'no'].includes((tags.access ?? '').trim().toLowerCase())) return false;
  if (['residential', 'private'].includes((tags['garden:type'] ?? '').trim().toLowerCase()))
    return false;
  if (tags.building && tags.building !== 'no') return false;
  if (tags['building:part'] && tags['building:part'] !== 'no') return false;
  if (tags.landuse === 'residential') return false;
  return true;
}

/** OSM tags that make a polygon a green space. Returns null for the rest. */
export function greenKindFor(tags: Tags): GreenKind | null {
  if (tags.leisure === 'garden') return isPublicGarden(tags) ? 'garden' : null;
  switch (tags.leisure) {
    case 'park':
    case 'dog_park':
    case 'common':
    case 'nature_reserve':
      return tags.leisure;
  }
  switch (tags.landuse) {
    case 'grass':
    case 'recreation_ground':
    case 'forest':
      return tags.landuse;
  }
  if (tags.natural === 'wood') return 'wood';
  return null;
}

/**
 * `osm:w123` from an osmium unique id. Points and plain ids come through as
 * `n6` / `w123` / `r45`. Polygons come through as areas, `a<N>`: osmium
 * numbers an area 2 * way id (even) or 2 * relation id + 1 (odd).
 * Null if malformed.
 */
export function osmObjectId(uniqueId: string | number | undefined): string | null {
  if (typeof uniqueId !== 'string') return null;
  if (/^[nwr]\d+$/.test(uniqueId)) return `${uniqueId}`;
  const area = /^a(\d+)$/.exec(uniqueId);
  if (!area) return null;
  const n = Number(area[1]);
  return n % 2 === 0 ? `w${n / 2}` : `r${(n - 1) / 2}`;
}

export const parkIdFor = (uniqueId: string | number | undefined): string | null => {
  const id = osmObjectId(uniqueId);
  return id ? `osm:${id}` : null;
};

/** OS Open Greenspace `function` values we drop: not places to walk a dog. */
const OS_DROPPED = new Set([
  'Allotments Or Community Growing Spaces',
  'Bowling Green',
  'Golf Course',
  'Other Sports Facility',
  'Tennis Court',
]);

export function osKeep(fn: string | null | undefined): boolean {
  return !!fn && !OS_DROPPED.has(fn);
}

export function osKind(fn: string): string {
  return fn
    .toLowerCase()
    .replace(/[^a-z]+/g, '_')
    .replace(/^_|_$/g, '');
}
