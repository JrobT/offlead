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
