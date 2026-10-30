import type { Walk } from '@offlead/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OffleadDB } from '../../lib/db/schema';
import type { ShareFile, ShareProvider } from '../../lib/platform/types';
import { fixtureFinished, fixtureLoop } from '../summary/fixtures';
import { exportAllWalks, exportWalk } from './gpxExport';

let db: OffleadDB;

function provider() {
  return {
    shareSheet: vi.fn<ShareProvider['shareSheet']>(async () => undefined),
    saveImage: vi.fn<ShareProvider['saveImage']>(async () => undefined),
    shareFile: vi.fn<ShareProvider['shareFile']>(async () => undefined),
  };
}

const sent = (share: ReturnType<typeof provider>, call = 0) =>
  share.shareFile.mock.calls[call] as [ShareFile, string];
const text = (file: ShareFile) => file.blob.text();
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

beforeEach(async () => {
  db = new OffleadDB(`gpx-${Math.random()}`);
  await db.loops.put(fixtureLoop);
});
afterEach(async () => {
  await db.delete();
});

describe('exportWalk', () => {
  it('sends one walk as a GPX file named for its day, with its loop name and every fix', async () => {
    const walk = fixtureFinished('w1');
    await db.walks.put(walk);
    const share = provider();
    const result = await exportWalk('w1', { db, share });
    expect(result).toEqual({
      status: 'done',
      fileName: expect.stringMatching(/^offlead-walk-\d{4}-\d{2}-\d{2}\.gpx$/) as string,
      count: 1,
    });
    const [file, title] = sent(share);
    expect(file.fileName).toBe((result as { fileName: string }).fileName);
    expect(file.blob.type).toBe('application/gpx+xml');
    expect(title).toBe('Offlead walk (GPX)');
    const gpx = await text(file);
    expect(gpx).toContain(`<name>${fixtureLoop.autoName}</name>`);
    expect(count(gpx, '<trk>')).toBe(1);
    expect(count(gpx, '<trkpt ')).toBe(walk.track.length);
  });

  it('names a walk with no loop "Free walk"', async () => {
    await db.walks.put({ ...fixtureFinished('w1'), loopId: undefined });
    const share = provider();
    await exportWalk('w1', { db, share });
    expect(await text(sent(share)[0])).toContain('<name>Free walk</name>');
  });

  it('splits at a pause', async () => {
    const walk = fixtureFinished('w1');
    const mid = walk.track[Math.floor(walk.track.length / 2)]!.t;
    await db.walks.put({ ...walk, pauses: [{ from: mid - 500, to: mid + 500 }] });
    const share = provider();
    await exportWalk('w1', { db, share });
    expect(count(await text(sent(share)[0]), '<trkseg>')).toBe(2);
  });

  it('says missing, and sends nothing, for an unknown id or a draft', async () => {
    await db.walks.put({ ...fixtureFinished('d'), recording: true } as Walk);
    const share = provider();
    expect(await exportWalk('nope', { db, share })).toEqual({ status: 'missing' });
    expect(await exportWalk('d', { db, share })).toEqual({ status: 'missing' });
    expect(share.shareFile).not.toHaveBeenCalled();
  });

  it('lets a failed hand-over reach the caller', async () => {
    await db.walks.put(fixtureFinished('w1'));
    const share = provider();
    share.shareFile.mockRejectedValueOnce(new Error('disk full'));
    await expect(exportWalk('w1', { db, share })).rejects.toThrow('disk full');
  });
});

describe('exportAllWalks', () => {
  it('sends every finished walk, oldest first, one track each, but no draft', async () => {
    const first = { ...fixtureFinished('a'), startedAt: Date.UTC(2026, 7, 3, 7) };
    const second = fixtureFinished('b', { loopId: null });
    await db.walks.bulkPut([second, first, { ...fixtureFinished('d'), recording: true } as Walk]);
    const share = provider();
    const result = await exportAllWalks({ db, share, now: Date.UTC(2026, 9, 29, 12) });
    expect(result).toEqual({ status: 'done', fileName: 'offlead-walks-2026-10-29.gpx', count: 2 });
    const gpx = await text(sent(share)[0]);
    expect(count(gpx, '<trk>')).toBe(2);
    expect(gpx.indexOf(`<name>${fixtureLoop.autoName}</name>`)).toBeLessThan(
      gpx.indexOf('<name>Free walk</name>'),
    );
    expect(gpx).toContain('<desc>Walk started 2026-08-03T07:00:00Z</desc>');
  });

  it('says empty, and sends nothing, when there are no finished walks', async () => {
    await db.walks.put({ ...fixtureFinished('d'), recording: true } as Walk);
    const share = provider();
    expect(await exportAllWalks({ db, share })).toEqual({ status: 'empty' });
    expect(share.shareFile).not.toHaveBeenCalled();
  });

  it('copes with a walk saved without a track', async () => {
    await db.walks.put({ ...fixtureFinished('a'), track: undefined } as unknown as Walk);
    const share = provider();
    expect((await exportAllWalks({ db, share })).status).toBe('done');
    expect(count(await text(sent(share)[0]), '<trkseg>')).toBe(0);
  });
});

describe('my places in the export', () => {
  const north = (lat: number, metres: number) => lat + metres / 111_320;
  const placeNear = (walk: Walk, metres: number, label: string, createdAt: number) => ({
    id: `p-${label}`,
    lat: north(walk.track[10]!.lat, metres),
    lng: walk.track[10]!.lng,
    label,
    createdAt,
  });
  const wpts = (gpx: string) =>
    [...gpx.matchAll(/<wpt [^>]*>.*?<name>(.*?)<\/name><\/wpt>/g)].map((m) => m[1]);

  it('one walk carries only the places within 150 m of its route, however old they are', async () => {
    const walk = fixtureFinished('w1');
    await db.walks.put(walk);
    await db.places.bulkPut([
      placeNear(walk, 20, 'Gate sticks', Date.UTC(2026, 9, 30)),
      // Made a year before the walk: still on its route.
      placeNear(walk, 120, 'Good bin', Date.UTC(2025, 9, 1)),
      // Inside the loop but out of range, and a place in another part of London.
      placeNear(walk, 300, 'Far cafe', 1),
      { id: 'elsewhere', lat: 51.55, lng: -0.3, label: 'Other side of town', createdAt: 2 },
    ]);
    const share = provider();
    await exportWalk('w1', { db, share });
    const gpx = await text(sent(share)[0]);
    expect(wpts(gpx)).toEqual(['Good bin', 'Gate sticks']);
    expect(gpx).not.toContain('Far cafe');
    expect(gpx).not.toContain('Other side of town');
    expect(gpx).toContain('<time>2026-10-30T00:00:00Z</time><name>Gate sticks</name>');
    // Waypoints come before the track in a GPX 1.1 file.
    expect(gpx.indexOf('<wpt ')).toBeLessThan(gpx.indexOf('<trk>'));
  });

  it('one walk with no place near it has no waypoints', async () => {
    await db.walks.put(fixtureFinished('w1'));
    await db.places.put({ id: 'far', lat: 51.55, lng: -0.3, label: 'Far', createdAt: 1 });
    const share = provider();
    await exportWalk('w1', { db, share });
    expect(await text(sent(share)[0])).not.toContain('<wpt');
  });

  it('all walks carries every place, oldest first, even one no walk passed', async () => {
    const walk = fixtureFinished('w1');
    await db.walks.put(walk);
    await db.places.bulkPut([
      { id: 'elsewhere', lat: 51.55, lng: -0.3, label: 'Other side of town', createdAt: 5 },
      placeNear(walk, 20, 'Gate sticks', 9),
      { id: 'bad', lat: 123, lng: 0, label: 'Off the globe', createdAt: 1 },
    ]);
    const share = provider();
    await exportAllWalks({ db, share });
    const gpx = await text(sent(share)[0]);
    expect(wpts(gpx)).toEqual(['Other side of town', 'Gate sticks']);
    expect(count(gpx, '<trk>')).toBe(1);
  });

  it('writes the walker’s words safely', async () => {
    await db.walks.put(fixtureFinished('w1'));
    await db.places.put({ id: 'x', lat: 51.46, lng: -0.14, label: 'Bins & <bags>', createdAt: 1 });
    const share = provider();
    await exportAllWalks({ db, share });
    expect(await text(sent(share)[0])).toContain('<name>Bins &amp; &lt;bags&gt;</name>');
  });

  it('all walks with only places still makes a file; with neither it says empty', async () => {
    const share = provider();
    expect(await exportAllWalks({ db, share })).toEqual({ status: 'empty' });
    await db.places.put({ id: 'x', lat: 51.46, lng: -0.14, label: 'Good bin', createdAt: 1 });
    const result = await exportAllWalks({ db, share, now: Date.UTC(2026, 9, 30, 12) });
    expect(result).toEqual({ status: 'done', fileName: 'offlead-walks-2026-10-30.gpx', count: 0 });
    const gpx = await text(sent(share)[0]);
    expect(wpts(gpx)).toEqual(['Good bin']);
    expect(gpx).not.toContain('<trk>');
  });
});
