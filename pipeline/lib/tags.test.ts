import { describe, expect, it } from 'vitest';
import {
  ALIAS_KINDS,
  MIN_GARDEN_AREA_M2,
  gardenBigEnough,
  greenKindFor,
  isPublicGarden,
  osKeep,
  osmObjectId,
  parkIdFor,
  pinTypeFor,
} from './tags';

describe('pinTypeFor', () => {
  it.each([
    [{ amenity: 'drinking_water' }, 'water'],
    [{ amenity: 'waste_basket', waste: 'dog_excrement' }, 'dog_bin'],
    [{ amenity: 'waste_basket', waste: 'dog_excrement;trash' }, 'dog_bin'],
    [{ amenity: 'waste_basket', vending: 'excrement_bags' }, 'dog_bin'],
    [{ amenity: 'waste_basket' }, 'bin'],
    [{ amenity: 'waste_basket', waste: 'trash' }, 'bin'],
    [{ leisure: 'dog_park' }, 'dog_park'],
    [{ amenity: 'pub', dog: 'yes' }, 'dog_pub'],
    [{ amenity: 'pub', dog: 'yes;leashed' }, 'dog_pub'],
    [{ amenity: 'pub', dog: 'leashed; yes' }, 'dog_pub'],
  ])('%j -> %s', (tags, want) => {
    expect(pinTypeFor(tags)).toBe(want);
  });

  it.each([
    [{ amenity: 'pub' }],
    [{ amenity: 'pub', dog: 'no' }],
    [{ amenity: 'pub', dog: 'leashed' }],
    [{ amenity: 'cafe', dog: 'yes' }],
    [{ leisure: 'park' }],
    [{ waste: 'dog_excrement' }], // not a waste_basket
    [{}],
  ])('%j is not a pin', (tags) => {
    expect(pinTypeFor(tags)).toBeNull();
  });
});

describe('greenKindFor', () => {
  it.each([
    [{ leisure: 'park' }, 'park'],
    [{ leisure: 'dog_park' }, 'dog_park'],
    [{ leisure: 'common' }, 'common'],
    [{ leisure: 'nature_reserve' }, 'nature_reserve'],
    [{ landuse: 'grass' }, 'grass'],
    [{ landuse: 'recreation_ground' }, 'recreation_ground'],
    [{ landuse: 'forest' }, 'forest'],
    [{ natural: 'wood' }, 'wood'],
  ])('%j -> %s', (tags, want) => {
    expect(greenKindFor(tags)).toBe(want);
  });

  it('ignores other leisure, landuse and natural values', () => {
    expect(greenKindFor({ leisure: 'pitch' })).toBeNull();
    expect(greenKindFor({ landuse: 'residential' })).toBeNull();
    expect(greenKindFor({ natural: 'water' })).toBeNull();
  });
});

describe('public gardens', () => {
  it.each([
    [{ leisure: 'garden' }],
    [{ leisure: 'garden', 'garden:type': 'community' }],
    [{ leisure: 'garden', access: 'yes', name: 'Fenton Gardens' }],
    [{ leisure: 'garden', access: 'permissive' }],
  ])('%j is a public garden', (tags) => {
    expect(isPublicGarden(tags)).toBe(true);
    expect(greenKindFor(tags)).toBe('garden');
  });

  it.each([
    [{ leisure: 'garden', access: 'private' }],
    [{ leisure: 'garden', access: 'no' }],
    [{ leisure: 'garden', 'garden:type': 'residential' }],
    [{ leisure: 'garden', 'garden:type': 'private' }],
    [{ leisure: 'garden', building: 'house' }],
    [{ leisure: 'garden', 'building:part': 'yes' }],
    [{ leisure: 'garden', landuse: 'residential' }],
  ])('%j is not', (tags) => {
    expect(isPublicGarden(tags)).toBe(false);
    expect(greenKindFor(tags)).toBeNull();
  });

  it('a garden is never an OS alias kind, and tiny ones are dropped by area', () => {
    expect(ALIAS_KINDS.has('garden')).toBe(false);
    expect(gardenBigEnough(MIN_GARDEN_AREA_M2 - 1)).toBe(false);
    expect(gardenBigEnough(MIN_GARDEN_AREA_M2)).toBe(true);
  });
});

describe('osm ids', () => {
  it('keeps node, way and relation ids', () => {
    expect(osmObjectId('n8954753262')).toBe('n8954753262');
    expect(osmObjectId('w42')).toBe('w42');
    expect(osmObjectId('r7')).toBe('r7');
  });

  it('decodes osmium area ids (even = way, odd = relation)', () => {
    expect(osmObjectId('a84')).toBe('w42');
    expect(osmObjectId('a15')).toBe('r7');
    expect(parkIdFor('a84')).toBe('osm:w42');
  });

  it('rejects anything else', () => {
    expect(parkIdFor(undefined)).toBeNull();
    expect(parkIdFor('x12')).toBeNull();
    expect(parkIdFor(12)).toBeNull();
  });
});

describe('OS Open Greenspace filter', () => {
  it('keeps parks and drops sports and growing sites', () => {
    expect(osKeep('Public Park Or Garden')).toBe(true);
    expect(osKeep('Playing Field')).toBe(true);
    expect(osKeep('Golf Course')).toBe(false);
    expect(osKeep('Allotments Or Community Growing Spaces')).toBe(false);
    expect(osKeep(null)).toBe(false);
  });
});
