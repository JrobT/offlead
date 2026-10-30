import { describe, expect, it } from 'vitest';
import {
  encodePostcodeShard,
  findPostcode,
  isPostcodeShard,
  normalisePostcode,
  postcodeArea,
  type PostcodeShard,
} from './postcodes';

// Public landmark postcodes only (never a personal one).
const SW = [
  { postcode: 'SW1A 2AA', lat: 51.50354, lng: -0.12768 },
  { postcode: 'SW1A 1AA', lat: 51.50101, lng: -0.141563 },
  { postcode: 'SW1A 0AA', lat: 51.49984, lng: -0.124663 },
  { postcode: 'SW7 2DD', lat: 51.49668, lng: -0.17639 },
];

describe('normalisePostcode', () => {
  it.each([
    ['sw1a 1aa', 'SW1A 1AA'],
    ['SW1A1AA', 'SW1A 1AA'],
    ['  sw4   0aa ', 'SW4 0AA'],
    ['M1 1AE', 'M1 1AE'],
    ['EC1A 1BB', 'EC1A 1BB'],
    ['bt7 1nn', 'BT7 1NN'],
    ['gir0aa', 'GIR 0AA'],
  ])('reads %j as %s', (input, expected) => {
    expect(normalisePostcode(input)).toBe(expected);
  });

  it.each(['', 'SW1A', 'SW1A 1A', 'not a postcode', 'SW1A 1CC', '12345', 'SW1A 1AA extra'])(
    'refuses %j',
    (input) => {
      expect(normalisePostcode(input)).toBeNull();
    },
  );
});

describe('postcodeArea', () => {
  it.each([
    ['SW1A 1AA', 'SW'],
    ['M1 1AE', 'M'],
    ['EH1 2NG', 'EH'],
    ['BT7 1NN', 'BT'],
    ['W1A 0AX', 'W'],
  ])('%s is in area %s', (postcode, area) => {
    expect(postcodeArea(postcode)).toBe(area);
  });
});

describe('postcode shards', () => {
  const shard = encodePostcodeShard('SW', SW);

  it('groups full postcodes by outward code, sorted, with positions as differences', () => {
    expect(Object.keys(shard.units!)).toEqual(['SW1A', 'SW7']);
    const [codes, deltas] = shard.units!.SW1A!;
    expect(codes).toBe('0AA1AA2AA');
    // First absolute (in 0.0001° steps), then differences.
    expect(deltas.slice(0, 2)).toEqual([514_998, -1_247]);
    expect(deltas).toHaveLength(6);
    expect(isPostcodeShard(JSON.parse(JSON.stringify(shard)), 'SW')).toBe(true);
  });

  it('finds every postcode it was given, to 4 decimals', () => {
    for (const p of SW) {
      const found = findPostcode(shard, p.postcode);
      expect(found?.precision).toBe('postcode');
      expect(found!.point.lat).toBeCloseTo(p.lat, 4);
      expect(found!.point.lng).toBeCloseTo(p.lng, 4);
    }
  });

  it('says null for a postcode or district it does not have', () => {
    expect(findPostcode(shard, 'SW1A 9ZZ')).toBeNull();
    expect(findPostcode(shard, 'SW9 9ZZ')).toBeNull();
    // A prototype key is not a district.
    expect(findPostcode(shard, 'constructor 1AA')).toBeNull();
  });

  it('refuses a postcode from another area or a duplicate', () => {
    expect(() => encodePostcodeShard('SW', [{ postcode: 'SE1 1AA', lat: 51.5, lng: 0 }])).toThrow(
      /SW postcode/,
    );
    expect(() => encodePostcodeShard('SW', [SW[0]!, SW[0]!])).toThrow(/duplicate/);
  });

  it('falls back to the sector, then the district, where there are no full postcodes', () => {
    const bt = encodePostcodeShard('BT', [], {
      sectors: { 'BT7 1': [545_850, -59_350] },
      districts: { BT7: [545_800, -59_300], BT9: [545_700, -59_500] },
    });
    expect(bt.units).toBeUndefined();
    expect(findPostcode(bt, 'BT7 1NN')).toEqual({
      point: { lat: 54.585, lng: -5.935 },
      precision: 'sector',
    });
    expect(findPostcode(bt, 'BT7 3AA')).toEqual({
      point: { lat: 54.58, lng: -5.93 },
      precision: 'district',
    });
    expect(findPostcode(bt, 'BT8 1AA')).toBeNull();
  });

  it('treats a broken file as not found rather than a place', () => {
    const broken = {
      v: 1,
      area: 'SW',
      units: { SW1A: ['1AA', ['x', 1]], SW7: ['2DD', [0, 0]], SW3: ['1AA', []] },
    } as unknown as PostcodeShard;
    expect(findPostcode(broken, 'SW1A 1AA')).toBeNull();
    // 0°, 0° is in the sea off Africa, not in the UK.
    expect(findPostcode(broken, 'SW7 2DD')).toBeNull();
    expect(findPostcode(broken, 'SW3 1AA')).toBeNull();
    expect(isPostcodeShard({ v: 2, area: 'SW' }, 'SW')).toBe(false);
    expect(isPostcodeShard({ v: 1, area: 'SE' }, 'SW')).toBe(false);
    expect(isPostcodeShard({ v: 1, area: 'SW', units: [] }, 'SW')).toBe(false);
    expect(isPostcodeShard(null, 'SW')).toBe(false);
  });
});
