import { bboxAround, cellCentre, cellOf, type Loop } from '@offlead/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_BASE } from '../../lib/api/client';
import {
  applyParkScores,
  fetchParkScores,
  MIN_REPORTS,
  snapBoxOutwards,
  parkScoresBox,
  withParkScores,
} from './parkScores';

/** A synthetic square in London. */
const CELL = cellOf({ lat: 51.5, lng: -0.1 });

const loop = (parks: string[]): Loop => ({
  id: 'l1',
  geometry: '',
  distanceM: 3000,
  estDurationSec: 2400,
  greenShare: 0.7,
  offLead: { score: 0.2, confidence: 0.4, source: 'estimate' },
  pins: [],
  parksPassed: parks,
  autoName: 'A loop',
  seed: 1,
  start: { lat: 51.5, lng: -0.1 },
  createdAt: 0,
});
const score = (parkId: string, yes: number, no: number, unsure = 0) => ({
  parkId,
  yes,
  no,
  unsure,
});

afterEach(() => vi.unstubAllGlobals());

describe('applyParkScores', () => {
  it('keeps the estimate for a park with 2 reports', () => {
    const l = loop(['osm:w1']);
    expect(applyParkScores(l, [score('osm:w1', 2, 0)])).toBe(l);
  });

  it(`uses walkers' answers from ${MIN_REPORTS} reports`, () => {
    const out = applyParkScores(loop(['osm:w1']), [score('osm:w1', 3, 0)]);
    expect(out.offLead.source).toBe('reports');
    expect(out.offLead.score).toBe(1);
    expect(out.offLead.confidence).toBeGreaterThan(0.4);
  });

  it('scores a mixed park by its yes share, with "not sure" counting half', () => {
    const out = applyParkScores(loop(['osm:w1']), [score('osm:w1', 1, 1, 2)]);
    expect(out.offLead.score).toBe(0.5);
    const mostlyNo = applyParkScores(loop(['osm:w1']), [score('osm:w1', 1, 4)]);
    expect(mostlyNo.offLead.score).toBe(0.2);
  });

  it('pools only the parks that qualify and ignores parks the loop does not pass', () => {
    const out = applyParkScores(loop(['osm:w1', 'osm:w2']), [
      score('osm:w1', 4, 0),
      score('osm:w2', 0, 2), // too few
      score('osm:w3', 0, 9), // not on this loop
    ]);
    expect(out.offLead.score).toBe(1);
  });

  it('does not change the rest of the loop or mutate it', () => {
    const l = loop(['osm:w1']);
    const out = applyParkScores(l, [score('osm:w1', 0, 5)]);
    expect(out).toEqual({
      ...l,
      offLead: expect.objectContaining({ source: 'reports' }) as unknown,
    });
    expect(l.offLead.source).toBe('estimate');
  });
});

describe('snapBoxOutwards', () => {
  it('grows the box to the 0.01 degree grid and leaves grid values alone', () => {
    expect(snapBoxOutwards([-1.234567, 52.123457, -1.214567, 52.143457])).toEqual([
      -1.24, 52.12, -1.21, 52.15,
    ]);
    expect(snapBoxOutwards([-0.29, 51.29, -0.1, 51.3])).toEqual([-0.29, 51.29, -0.1, 51.3]);
  });
});

describe('fetchParkScores and withParkScores', () => {
  it('asks the Worker for the box and validates the answer', async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(() =>
      Promise.resolve(Response.json({ scores: [score('osm:w1', 3, 0)] })),
    );
    vi.stubGlobal('fetch', fetchMock);
    const scores = await fetchParkScores([-0.2, 51.4, -0.1, 51.5]);
    expect(scores).toEqual([score('osm:w1', 3, 0)]);
    expect(String(fetchMock.mock.calls[0]![0])).toBe(
      `${API_BASE}/park-scores?bbox=-0.20,51.40,-0.10,51.50`,
    );
  });

  it("asks round the square's centre, as wide as the bucket, never round the walker", async () => {
    expect(parkScoresBox(CELL, 3000)).toEqual(bboxAround(cellCentre(CELL), 3000));
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(String(url));
      return Response.json({ scores: [] });
    });
    await withParkScores([loop(['osm:w1'])], CELL, 3000);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toMatch(/\/park-scores\?bbox=-?\d+\.\d{2},\d+\.\d{2},-?\d+\.\d{2},\d+\.\d{2}$/);
  });

  it('leaves the loops alone when the Worker fails', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 500 }));
    const loops = [loop(['osm:w1'])];
    expect(await withParkScores(loops, CELL, 3000)).toBe(loops);
  });

  it('does not call the Worker for loops with no parks', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const loops = [loop([])];
    expect(await withParkScores(loops, CELL, 3000)).toBe(loops);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('applies the scores it gets', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ scores: [score('osm:w1', 0, 3)] }));
    const [out] = await withParkScores([loop(['osm:w1'])], CELL, 3000);
    expect(out!.offLead).toMatchObject({ source: 'reports', score: 0 });
  });
});
