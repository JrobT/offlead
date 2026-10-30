import { MAX_PLACES, PLACE_LABEL_MAX, type Place } from '@offlead/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addPlace, listPlaces, relabelPlace, removePlace } from './places';
import { OffleadDB } from './schema';

let db: OffleadDB;
beforeEach(() => {
  db = new OffleadDB(`places-${Math.random()}`);
});
afterEach(async () => {
  await db.delete();
});

describe('addPlace', () => {
  it('keeps the position, a cleaned label and the time, under a new id', async () => {
    const result = await addPlace(db, { lat: 51.46, lng: -0.14, label: '  Good\n bin ' }, 1234);
    expect(result.status).toBe('added');
    const place = (result as { place: Place }).place;
    expect(place).toMatchObject({ lat: 51.46, lng: -0.14, label: 'Good bin', createdAt: 1234 });
    expect(place.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await db.places.get(place.id)).toEqual(place);
  });

  it('cuts a very long label at the limit', async () => {
    const result = await addPlace(db, { lat: 51.46, lng: -0.14, label: 'x'.repeat(500) });
    expect((result as { place: Place }).place.label).toHaveLength(PLACE_LABEL_MAX);
  });

  it('refuses an empty label or a position off the globe, and keeps nothing', async () => {
    expect(await addPlace(db, { lat: 51.46, lng: -0.14, label: '   ' })).toEqual({
      status: 'invalid',
    });
    expect(await addPlace(db, { lat: 91, lng: -0.14, label: 'Cafe' })).toEqual({
      status: 'invalid',
    });
    expect(await addPlace(db, { lat: Number.NaN, lng: 0, label: 'Cafe' })).toEqual({
      status: 'invalid',
    });
    expect(await db.places.count()).toBe(0);
  });

  it(`stops at ${MAX_PLACES} places and says so, rather than dropping one`, async () => {
    await db.places.bulkPut(
      Array.from({ length: MAX_PLACES }, (_, i) => ({
        id: `p${i}`,
        lat: 51.46,
        lng: -0.14,
        label: `Place ${i}`,
        createdAt: i,
      })),
    );
    expect(await addPlace(db, { lat: 51.46, lng: -0.14, label: 'One too many' })).toEqual({
      status: 'full',
    });
    expect(await db.places.count()).toBe(MAX_PLACES);
    expect(await db.places.get('p0')).toBeDefined();
  });
});

describe('listPlaces, relabelPlace and removePlace', () => {
  it('lists oldest first', async () => {
    await addPlace(db, { lat: 51.46, lng: -0.14, label: 'second' }, 2000);
    await addPlace(db, { lat: 51.47, lng: -0.15, label: 'first' }, 1000);
    expect((await listPlaces(db)).map((p) => p.label)).toEqual(['first', 'second']);
  });

  it('changes only the label', async () => {
    const added = await addPlace(db, { lat: 51.46, lng: -0.14, label: 'Bin' }, 5);
    const { place } = added as { place: Place };
    const changed = await relabelPlace(db, place.id, '  Good bin  ');
    expect(changed).toEqual({ ...place, label: 'Good bin' });
    expect(await db.places.get(place.id)).toEqual({ ...place, label: 'Good bin' });
  });

  it('does not relabel to nothing, or a place that is not there', async () => {
    const { place } = (await addPlace(db, { lat: 51.46, lng: -0.14, label: 'Bin' })) as {
      place: Place;
    };
    expect(await relabelPlace(db, place.id, '  ')).toBeUndefined();
    expect(await relabelPlace(db, 'nope', 'Bin')).toBeUndefined();
    expect((await db.places.get(place.id))!.label).toBe('Bin');
  });

  it('removes a place, and removing one that is gone is fine', async () => {
    const { place } = (await addPlace(db, { lat: 51.46, lng: -0.14, label: 'Bin' })) as {
      place: Place;
    };
    await removePlace(db, place.id);
    await removePlace(db, place.id);
    expect(await db.places.count()).toBe(0);
  });
});
