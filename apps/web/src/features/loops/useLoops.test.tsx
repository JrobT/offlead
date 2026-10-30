import {
  candidateLoopId,
  cellOf,
  GRID_LAT_DEG,
  GRID_LNG_DEG,
  clearAreaContextCache,
  decodePolyline,
  clearTileCaches,
  lineLengthMeters,
  OPENFREEMAP_TILEJSON_URL,
  type LatLng,
  type Line,
  LOOPS_CALLS_PER_REQUEST,
  LoopsRequestSchema,
  targetBucket,
  type LoopCandidate,
  type LoopsRequest,
} from '@offlead/core';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_BASE } from '../../lib/api/client';
import { DATA_BASE_STORAGE_KEY } from '../../lib/dogData/config';
import { buildGreenArchive, buildPinsArchive, rangeResponse } from '../../lib/dogData/fixture';
import { clearDogDataCache } from '../../lib/dogData/load';
import { db } from '../../lib/db/schema';
import { strings } from '../../strings';
import type { LoopQuery, LoopsState } from './contract';
import {
  loopsRequestBody,
  loopsStateCopy,
  MAX_EXCLUDED_SEEDS,
  sessionKey,
  topUpsFor,
  useLoops,
} from './useLoops';

// The real OpenFreeMap tile over Clapham Common (London; packages/core/test-fixtures).
// Every other tile is empty (204), so loops away from it are 0% green.
const TILE = gunzipSync(
  readFileSync(
    path.resolve(
      import.meta.dirname,
      '../../../../../packages/core/test-fixtures/14-8185-5451.pbf.gz',
    ),
  ),
);
const TEMPLATE = 'https://tiles.test/planet/{z}/{x}/{y}.pbf';

// Positions in metres from the middle of Clapham Common.
const ORIGIN: [number, number] = [-0.1475, 51.4588];
const KY = 111_195;
const KX = KY * Math.cos((ORIGIN[1] * Math.PI) / 180);
const m = (x: number, y: number): [number, number] => [ORIGIN[0] + x / KX, ORIGIN[1] + y / KY];
const START: LatLng = { lng: ORIGIN[0], lat: ORIGIN[1] };

/** 20 minutes at the default 72 m/min. */
const QUERY: LoopQuery = { goal: { kind: 'time', minutes: 20 }, start: START, startSource: 'gps' };
const TARGET = 1440;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A 360 × 360 m loop (1,440 m) with its south-west corner at (x, y) m. */
function square(seed: number, x: number, y: number): LoopCandidate {
  const coordinates: Line = [m(x, y), m(x + 360, y), m(x + 360, y + 360), m(x, y + 360), m(x, y)];
  const distanceMeters = lineLengthMeters(coordinates);
  return { seed, distanceMeters, durationSeconds: distanceMeters / 1.2, coordinates };
}

// Three loops on the Common, 40 m or more apart: green, round, on target.
const goodAt = [
  [-400, -300],
  [0, -300],
  [-200, 100],
  [-560, 100],
] as const;
const good = (seed: number, i = seed % goodAt.length) => square(seed, goodAt[i]![0], goodAt[i]![1]);
/** Streets 3 km east: no green at all, so below the quality bar. */
const grey = (seed: number) => square(seed, 3000 + seed * 500, 0);

type LoopsReply =
  | { candidates: LoopCandidate[] }
  | { status: number; body?: unknown; headers?: Record<string, string> }
  | { throws: Error }
  | { wait: Promise<{ candidates: LoopCandidate[] }> };

let replies: LoopsReply[];
let requests: { body: LoopsRequest; signal: AbortSignal | undefined }[];
/** Local PMTiles archives served at https://data.test/ (never the real bucket), and what was asked for. */
let dataArchives: Record<string, Uint8Array>;
let dataRequests: string[];
/** Every read that left the phone besides POST /loops: data ranges and park-scores URLs. */
let reads: string[];

function stubFetch() {
  requests = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === OPENFREEMAP_TILEJSON_URL) return Response.json({ tiles: [TEMPLATE] });
    if (url.startsWith('https://data.test/')) {
      dataRequests.push(url);
      reads.push(`${url} ${new Headers(init?.headers).get('range')}`);
      const archive = dataArchives[url];
      if (!archive) return new Response('not found', { status: 404 });
      const { status, headers, body } = rangeResponse(
        archive,
        new Headers(init?.headers).get('range'),
      );
      return new Response(body.slice().buffer as ArrayBuffer, { status, headers });
    }
    if (url.startsWith('https://tiles.test/')) {
      return url.endsWith('/14/8185/5451.pbf')
        ? new Response(TILE, { status: 200 })
        : new Response(null, { status: 204 });
    }
    if (url.startsWith(`${API_BASE}/park-scores`)) {
      reads.push(url);
      return Response.json({ scores: [] });
    }
    if (url === `${API_BASE}/loops`) {
      requests.push({
        body: JSON.parse(String(init?.body)) as LoopsRequest,
        signal: init?.signal ?? undefined,
      });
      const reply = replies.shift();
      if (!reply) throw new Error('unexpected /loops request');
      if ('throws' in reply) throw reply.throws;
      if ('wait' in reply) return Response.json({ ...(await reply.wait), cached: false });
      if ('candidates' in reply)
        return Response.json({ candidates: reply.candidates, cached: false });
      return Response.json(reply.body ?? {}, { status: reply.status, headers: reply.headers });
    }
    throw new Error(`unexpected fetch ${url}`);
  });
}

beforeEach(async () => {
  clearAreaContextCache();
  clearTileCaches();
  clearDogDataCache();
  localStorage.removeItem(DATA_BASE_STORAGE_KEY);
  dataArchives = {};
  dataRequests = [];
  reads = [];
  replies = [];
  stubFetch();
  await Promise.all([db.loops.clear(), db.walks.clear(), db.favourites.clear()]);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function settle(result: { current: { state: LoopsState } }) {
  await waitFor(() => expect(result.current.state.status).not.toBe('loading'), { timeout: 5000 });
  return result.current.state;
}

describe('useLoops', () => {
  it('starts in loading with the DESIGN.md copy, and stays there without a query', () => {
    replies.push({ candidates: [good(0), good(1), good(2)] });
    const { result } = renderHook(() => useLoops(null));
    expect(result.current.state).toEqual({ status: 'loading' });
    expect(loopsStateCopy(result.current.state)).toBe("Teemo's sniffing out loops near you…");
    expect(requests).toHaveLength(0);
  });

  it('returns 3 scored, named loops, saves them to Dexie, and asks once', async () => {
    replies.push({ candidates: [good(0), good(1), good(2), grey(3)] });
    const { result } = renderHook(() => useLoops(QUERY));
    const state = await settle(result);
    expect(state.status).toBe('ready');
    if (state.status !== 'ready') return;
    expect(state.loops).toHaveLength(3);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.body).toEqual({
      // The ~500 m grid square, never the position, the distance bucket, never the walker's own
      // target, and no install id (decision 67, PRIV-07).
      cell: cellOf(START),
      targetMeters: targetBucket(TARGET),
      requestId: expect.stringMatching(UUID) as unknown,
    });
    expect(LoopsRequestSchema.safeParse(requests[0]!.body).success).toBe(true);
    for (const loop of state.loops) {
      expect(loop.distanceM).toBeGreaterThan(TARGET * 0.9);
      expect(loop.distanceM).toBeLessThan(TARGET * 1.1);
      expect(loop.greenShare).toBeGreaterThan(0.5);
      expect(loop.autoName).toMatch(/^Clapham Common( & [A-Z][a-z]+ Pond)? loop/);
      expect(loop.parksPassed).toContain('osm:r1290065');
      expect(loop.offLead.source).toBe('estimate');
      expect(loop.estDurationSec).toBe(Math.round((loop.distanceM / 72) * 60));
      expect(loop.id).toMatch(/^l_/);
    }
    expect(new Set(state.loops.map((l) => l.autoName)).size).toBe(3);
    expect(loopsStateCopy(state)).toBe(strings.loops.ready);
    const saved = await db.loops.toArray();
    expect(saved.map((l) => l.id).sort()).toEqual(state.loops.map((l) => l.id).sort());
  });

  it('starts each loop at its point nearest the walker, keeping its id, length and time', async () => {
    const routed = [good(0), good(1), good(2)];
    replies.push({ candidates: routed });
    const { result } = renderHook(() => useLoops(QUERY));
    const state = await settle(result);
    if (state.status !== 'ready') throw new Error(`expected ready, got ${state.status}`);
    // The walker is at (0, 0): 40 m east of square 0's east side, on square 1's west side, and
    // 100 m south of square 2's south side. Each loop now starts there (a point on that side).
    const nearest: Record<number, [number, number]> = { 0: m(-40, 0), 1: m(0, 0), 2: m(0, 100) };
    for (const loop of state.loops) {
      const line = decodePolyline(loop.geometry);
      const [lng, lat] = line[0]!;
      const [eLng, eLat] = nearest[loop.seed]!;
      expect(Math.abs(lng - eLng) * KX, `seed ${loop.seed} x`).toBeLessThan(2);
      expect(Math.abs(lat - eLat) * KY, `seed ${loop.seed} y`).toBeLessThan(2);
      expect(line[line.length - 1]).toEqual(line[0]); // still closed
      const candidate = routed.find((c) => c.seed === loop.seed)!;
      // Same loop: the id of the routed line (so favourites and walks still match), its length.
      expect(loop.id).toBe(candidateLoopId(candidate));
      expect(loop.distanceM).toBe(Math.round(candidate.distanceMeters));
      expect(lineLengthMeters(line)).toBeCloseTo(candidate.distanceMeters, -1);
      // `start` stays the walker's position (the card measures how far away the loop starts).
      expect(loop.start).toEqual(START);
    }
  });

  it('sends the bucket: two targets in one bucket send the same length and share seeds', () => {
    // 1,440 m (20 min at 72 m/min) and 1,460 m (a slightly faster calibrated pace).
    expect(targetBucket(1440)).toBe(targetBucket(1460));
    expect(sessionKey(START, 1440)).toBe(sessionKey(START, 1460));
  });

  it('keeps seeds per square and target: a fresh load in the same square, then a shuffle, excludes both', async () => {
    // 20 m north-east: the same ~500 m square.
    const nearby: LatLng = { lng: START.lng + 20 / KX, lat: START.lat + 20 / KY };
    expect(sessionKey(nearby, TARGET)).toBe(sessionKey(START, TARGET));
    expect(sessionKey(START, TARGET + 72)).not.toBe(sessionKey(START, TARGET));

    replies.push({ candidates: [good(0), good(1), good(2)] });
    const { result, rerender } = renderHook(({ q }) => useLoops(q), {
      initialProps: { q: QUERY },
    });
    expect((await settle(result)).status).toBe('ready');

    // A fresh load from the new spot sends no exclusions, and shows its loops afresh.
    replies.push({ candidates: [good(3, 0), good(4, 1), good(5, 2)] });
    rerender({ q: { ...QUERY, start: nearby } });
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]!.body.cell).toEqual(requests[0]!.body.cell);
    expect(requests[1]!.body.excludeSeeds).toBeUndefined();
    expect((await settle(result)).status).toBe('ready');

    // A shuffle excludes every seed this square and target has given.
    replies.push({ candidates: [] }, { candidates: [] }, { candidates: [] });
    act(() => result.current.shuffle());
    await waitFor(() => expect(result.current.shuffling).toBe(false));
    expect(requests[2]!.body.excludeSeeds).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('excludes the seeds the Worker reports empty, as well as the seeds received', async () => {
    replies.push({
      status: 200,
      body: { candidates: [good(0), grey(1)], cached: false, emptySeeds: [2, 3] },
    });
    replies.push({ candidates: [grey(4)] });
    replies.push({ candidates: [] });
    const { result } = renderHook(() => useLoops(QUERY));
    await settle(result);
    expect(requests[1]!.body.excludeSeeds).toEqual([0, 1, 2, 3]);
    expect(requests[2]!.body.excludeSeeds).toEqual([0, 1, 2, 3, 4]);
  });

  it('makes two top-ups for a short walk, excluding every seed received, then shows 2 (partial)', async () => {
    replies.push({ candidates: [good(0), good(1), grey(2), grey(3)] });
    replies.push({ candidates: [grey(4), grey(5)] });
    replies.push({ candidates: [grey(6)] });
    const { result } = renderHook(() => useLoops(QUERY));
    const state = await settle(result);
    expect(requests).toHaveLength(3);
    expect(requests[1]!.body.excludeSeeds).toEqual([0, 1, 2, 3]);
    expect(requests[2]!.body.excludeSeeds).toEqual([0, 1, 2, 3, 4, 5]);
    // One load, one request id: the Worker charges the first call only.
    expect(new Set(requests.map((r) => r.body.requestId)).size).toBe(1);
    expect(requests.length).toBeLessThanOrEqual(LOOPS_CALLS_PER_REQUEST);
    expect(state).toMatchObject({ status: 'partial', reason: 'below_quality_bar' });
    if (state.status !== 'partial') return;
    expect(state.loops).toHaveLength(2);
    expect(loopsStateCopy(state)).toBe(
      'Only two good loops from here. Try 30 or 50 minutes for more.',
    );
    expect(loopsStateCopy({ ...state, loops: state.loops.slice(0, 1) })).toBe(
      'Only one loop here is worth walking. Try 30 or 50 minutes for more.',
    );
  });

  it('asks a top-up for a shorter length when the loops received ran long (decision 70)', async () => {
    // Nine loops at 1.3 times the target, all out of the window: ask for 1 / 1.3, in 5% steps.
    const long = (seed: number) => {
      const [x, y] = goodAt[seed % goodAt.length]!;
      const side = (TARGET * 1.3) / 4;
      const coordinates: Line = [
        m(x, y),
        m(x + side, y),
        m(x + side, y + side),
        m(x, y + side),
        m(x, y),
      ];
      const distanceMeters = lineLengthMeters(coordinates);
      return { seed, distanceMeters, durationSeconds: distanceMeters / 1.2, coordinates };
    };
    replies.push({ candidates: [0, 1, 2, 3, 4, 5, 6, 7, 8].map(long) });
    replies.push({ candidates: [good(9, 0), good(10, 1), good(11, 2)] });
    const { result } = renderHook(() => useLoops(QUERY));
    const state = await settle(result);
    expect(state.status).toBe('ready');
    expect(requests).toHaveLength(2);
    expect(requests[0]!.body.lengthPercent).toBeUndefined();
    expect(requests[1]!.body.lengthPercent).toBe(75);
    expect(LoopsRequestSchema.safeParse(requests[1]!.body).success).toBe(true);
  });

  it('tops up while fewer than 3 clear the usual bars, then drops the loop that only filled a gap', async () => {
    // A green loop 55% on roads: shown only to fill a gap (decision 70).
    const roady = (seed: number): LoopCandidate => {
      const [x, y] = goodAt[3];
      const corners: [number, number][] = [
        [x, y],
        [x + 360, y],
        [x + 360, y + 360],
        [x, y + 360],
        [x, y],
      ];
      const coordinates: Line = [];
      for (let i = 0; i < 4; i++) {
        const [ax, ay] = corners[i]!;
        const [bx, by] = corners[i + 1]!;
        for (let k = 0; k < 5; k++)
          coordinates.push(m(ax + ((bx - ax) * k) / 5, ay + ((by - ay) * k) / 5));
      }
      coordinates.push(m(x, y));
      const distanceMeters = lineLengthMeters(coordinates);
      return {
        seed,
        distanceMeters,
        durationSeconds: distanceMeters / 1.2,
        coordinates,
        wayKinds: [
          [0, 11, 'road'],
          [11, 20, 'path'],
        ],
      };
    };
    replies.push({ candidates: [good(0, 0), good(1, 1), roady(2)] });
    replies.push({ candidates: [good(3, 2)] });
    const { result } = renderHook(() => useLoops(QUERY));
    const state = await settle(result);
    expect(requests).toHaveLength(2);
    expect(state.status).toBe('ready');
    if (state.status !== 'ready') return;
    expect(state.loops.map((l) => l.seed).sort()).toEqual([0, 1, 3]);

    // When the top-ups find nothing better, it fills the gap, last.
    replies.push({ candidates: [good(10, 0), good(11, 1), roady(12)] });
    replies.push({ candidates: [grey(13)] });
    replies.push({ candidates: [grey(14)] });
    const again = renderHook(() => useLoops({ ...QUERY, goal: { kind: 'time', minutes: 21 } }));
    const filled = await settle(again.result);
    expect(requests).toHaveLength(5);
    expect(filled.status).toBe('ready');
    if (filled.status !== 'ready') return;
    expect(filled.loops.map((l) => l.seed)).toEqual([
      ...filled.loops.slice(0, 2).map((l) => l.seed),
      12,
    ]);
  });

  it('is ready when the top-up finds the third loop', async () => {
    replies.push({ candidates: [good(0), good(1), grey(2)] });
    replies.push({ candidates: [good(3, 2)] });
    const { result } = renderHook(() => useLoops(QUERY));
    const state = await settle(result);
    expect(state.status).toBe('ready');
    expect(requests).toHaveLength(2);
  });

  it('reports none, with the reason and copy, when nothing passes after the top-up', async () => {
    replies.push({ candidates: [grey(0), grey(1)] });
    replies.push({ candidates: [grey(2)] });
    replies.push({ candidates: [grey(3)] });
    const { result } = renderHook(() => useLoops(QUERY));
    const state = await settle(result);
    expect(state).toEqual({ status: 'none', reason: 'below_quality_bar' });
    expect(requests).toHaveLength(3);
    expect(loopsStateCopy(state)).toBe(
      'No great loops from here yet. Try a different time, or start from the nearest park.',
    );
    expect(await db.loops.count()).toBe(0);
  });

  it('says none_in_window when the Worker found no loops at all', async () => {
    replies.push({ candidates: [] }, { candidates: [] }, { candidates: [] });
    const { result } = renderHook(() => useLoops(QUERY));
    expect(await settle(result)).toEqual({ status: 'none', reason: 'none_in_window' });
  });

  it('is offline when the network fails, with the No signal copy', async () => {
    replies.push({ throws: new TypeError('Failed to fetch') });
    const { result } = renderHook(() => useLoops(QUERY));
    const state = await settle(result);
    expect(state).toEqual({ status: 'offline' });
    expect(loopsStateCopy(state)).toBe(
      "No signal. Teemo can't sniff out loops offline. Try again when you're connected.",
    );
  });

  it('turns a Worker 429 into "Busy morning", with Retry-After', async () => {
    // Exactly what the Worker sends (apps/worker/src/guards.ts tooManyRequests).
    replies.push({
      status: 429,
      body: { error: 'rate_limited', message: 'Too many requests. Try again later.' },
      headers: { 'Retry-After': '60' },
    });
    const { result } = renderHook(() => useLoops(QUERY));
    const state = await settle(result);
    expect(state).toEqual({ status: 'busy', retryAfterSec: 60 });
    expect(loopsStateCopy(state)).toBe('Busy morning. Try again in a minute.');
  });

  it('treats a 503 upstream_busy (routing quota gone) as busy too', async () => {
    replies.push({
      status: 503,
      body: { error: 'upstream_busy', message: 'The routing service is busy.' },
      headers: { 'Retry-After': '60' },
    });
    const { result } = renderHook(() => useLoops(QUERY));
    expect(await settle(result)).toEqual({ status: 'busy', retryAfterSec: 60 });
  });

  it('is error on a 502 or a malformed answer, and retry repeats the request', async () => {
    replies.push({ status: 502, body: { error: 'upstream_error', message: 'x' } });
    const { result } = renderHook(() => useLoops(QUERY));
    const state = await settle(result);
    expect(state).toEqual({ status: 'error' });
    expect(loopsStateCopy(state)).toBe(strings.loops.error);

    replies.push({ candidates: [good(0), good(1), good(2)] });
    act(() => result.current.retry());
    expect(result.current.state.status).toBe('loading');
    expect((await settle(result)).status).toBe('ready');
    expect(requests).toHaveLength(2);
    expect(requests[1]!.body.excludeSeeds).toBeUndefined();
    // A retry is a new load: a new request id.
    expect(requests[1]!.body.requestId).not.toBe(requests[0]!.body.requestId);
  });

  it('keeps a top-up failure quiet when there are loops to show', async () => {
    replies.push({ candidates: [good(0), grey(1)] });
    replies.push({ status: 429, body: { error: 'rate_limited', message: 'x' } });
    const { result } = renderHook(() => useLoops(QUERY));
    const state = await settle(result);
    expect(state.status).toBe('partial');
  });

  it('shuffles with new seeds and never repeats a loop already shown', async () => {
    replies.push({ candidates: [good(0), good(1), good(2)] });
    const { result } = renderHook(() => useLoops(QUERY));
    const first = await settle(result);
    if (first.status !== 'ready') throw new Error('expected ready');
    const shownIds = first.loops.map((l) => l.id);

    // The router sends loop 0's route again under a new seed, plus one new loop.
    let release!: (v: { candidates: LoopCandidate[] }) => void;
    replies.push({ wait: new Promise((r) => (release = r)) });
    replies.push({ candidates: [] });
    act(() => result.current.shuffle());
    expect(result.current.shuffling).toBe(true);
    expect(result.current.state).toBe(first); // the cards stay up meanwhile
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]!.body.excludeSeeds).toEqual([0, 1, 2]);
    release({ candidates: [{ ...good(0), seed: 8 }, good(9, 3)] });

    await waitFor(() => expect(result.current.shuffling).toBe(false));
    const next = result.current.state;
    expect(next.status).toBe('partial');
    if (next.status !== 'partial') return;
    expect(next.loops.map((l) => l.seed)).toEqual([9]);
    expect(next.loops.some((l) => shownIds.includes(l.id))).toBe(false);
    // The single top-up excludes the shuffle's seeds as well.
    expect(requests[2]!.body.excludeSeeds).toEqual([0, 1, 2, 8, 9]);
    // The shuffle has its own request id, shared by its top-up.
    expect(requests[1]!.body.requestId).not.toBe(requests[0]!.body.requestId);
    expect(requests[2]!.body.requestId).toBe(requests[1]!.body.requestId);
  });

  it('a shuffle that finds only loops already shown says too_similar', async () => {
    replies.push({ candidates: [good(0), good(1), good(2)] });
    const { result } = renderHook(() => useLoops(QUERY));
    await settle(result);
    replies.push({ candidates: [{ ...good(1), seed: 8 }] }, { candidates: [] }, { candidates: [] });
    act(() => result.current.shuffle());
    await waitFor(() => expect(result.current.shuffling).toBe(false));
    expect(result.current.state).toEqual({ status: 'none', reason: 'too_similar' });
  });

  it('tops up twice up to 45 minutes and once above, within one request id', () => {
    expect(topUpsFor(20 * 72)).toBe(2);
    expect(topUpsFor(45 * 72)).toBe(2);
    expect(topUpsFor(46 * 72)).toBe(1);
    expect(1 + topUpsFor(500)).toBeLessThanOrEqual(LOOPS_CALLS_PER_REQUEST);
  });

  it('caps excludeSeeds at the Worker limit', () => {
    expect(MAX_EXCLUDED_SEEDS).toBe(256);
  });

  it('past the cap, keeps the newest seeds and tells the Worker to skip everything older', () => {
    const seeds = Array.from({ length: 300 }, (_, i) => i).filter((s) => s !== 20);
    const body = loopsRequestBody(START, TARGET, seeds, 'x');
    expect(body.excludeSeeds).toHaveLength(MAX_EXCLUDED_SEEDS);
    expect(body.excludeSeeds![0]).toBe(300 - MAX_EXCLUDED_SEEDS);
    expect(body.seedsFrom).toBe(300 - MAX_EXCLUDED_SEEDS);
    // Under the cap, nothing is skipped (old Workers ignore the field anyway).
    expect(loopsRequestBody(START, TARGET, [0, 1, 5], 'x').seedsFrom).toBeUndefined();
  });

  it('aborts the request in flight when the query changes, and ignores its answer', async () => {
    let releaseFirst!: (v: { candidates: LoopCandidate[] }) => void;
    replies.push({ wait: new Promise((r) => (releaseFirst = r)) });
    const { result, rerender } = renderHook(({ q }) => useLoops(q), {
      initialProps: { q: QUERY },
    });
    await waitFor(() => expect(requests).toHaveLength(1));

    replies.push({ candidates: [good(0), good(1), good(2)] });
    rerender({ q: { ...QUERY, goal: { kind: 'time', minutes: 21 } } });
    expect(result.current.state.status).toBe('loading');
    expect(requests[0]!.signal?.aborted).toBe(true);
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]!.body.targetMeters).toBe(targetBucket(21 * 72));

    releaseFirst({ candidates: [grey(5)] }); // late answer for the old query
    const state = await settle(result);
    expect(state.status).not.toBe('none');
  });

  it('aborts the request in flight on unmount', async () => {
    replies.push({ wait: new Promise(() => undefined) });
    const { unmount } = renderHook(() => useLoops(QUERY));
    await waitFor(() => expect(requests).toHaveLength(1));
    unmount();
    expect(requests[0]!.signal?.aborted).toBe(true);
  });

  it('ranks a loop walked in the last 7 days below an equal fresh one', async () => {
    const walked = good(0);
    await db.walks.put({
      id: 'w1',
      startedAt: Date.now() - 2 * 86_400_000,
      endedAt: Date.now() - 2 * 86_400_000 + 1_200_000,
      durationSec: 1200,
      movingSec: 1200,
      distanceM: 1440,
      stepsEst: 2000,
      goal: { kind: 'time', minutes: 20 },
      track: walked.coordinates.map(([lng, lat], i) => ({ lng, lat, t: i, accuracy: 5 })),
      greenShare: 1,
      parksPassed: [],
      newParks: [],
      schemaVersion: 1,
      syncState: 'local',
    });
    replies.push({ candidates: [walked, good(1)] }, { candidates: [] });
    const { result } = renderHook(() => useLoops(QUERY));
    const state = await settle(result);
    if (state.status !== 'partial') throw new Error(`expected partial, got ${state.status}`);
    expect(state.loops.map((l) => l.seed)).toEqual([1, 0]);
  });
});

describe('useLoops with dog data (T23)', () => {
  const DATA = 'https://data.test/dog';
  /** A pin at a corner of the first good loop, one 30 m off its edge, and one far away. */
  const pinsOnFirst = () =>
    buildPinsArchive([
      { id: 'osm:n1', type: 'water', at: m(-400, -300) },
      { id: 'osm:n2', type: 'dog_bin', at: m(-400 + 180, -300 - 30) },
      { id: 'osm:n3', type: 'dog_park', at: m(900, 900) },
      { id: 'osm:n4', type: 'bin', at: m(-400, -300) },
    ]);

  it('lists the dog pins within 50 m on each loop, read from local PMTiles over range requests', async () => {
    localStorage.setItem(DATA_BASE_STORAGE_KEY, DATA);
    dataArchives = {
      [`${DATA}/pins-gb.pmtiles`]: pinsOnFirst(),
      [`${DATA}/green-gb.pmtiles`]: buildGreenArchive([]),
    };
    replies.push({ candidates: [good(0), good(1), good(2)] });
    const { result } = renderHook(() => useLoops(QUERY));
    const state = await settle(result);
    expect(state.status).toBe('ready');
    if (state.status !== 'ready') return;
    const first = state.loops.find((l) => l.seed === 0)!;
    expect(first.pins.map((p) => [p.id, p.type]).sort()).toEqual([
      ['osm:n1', 'water'],
      ['osm:n2', 'dog_bin'],
    ]);
    // Only the configured local archives were read.
    expect(dataRequests.length).toBeGreaterThan(0);
    expect(dataRequests.every((u) => u.startsWith(`${DATA}/`))).toBe(true);
    // The loops are saved with their pins.
    const saved = await db.loops.get(first.id);
    expect(saved?.pins).toHaveLength(2);
  });

  it('reads the same dog data and park scores for two walkers in one square (decision 67)', async () => {
    localStorage.setItem(DATA_BASE_STORAGE_KEY, DATA);
    const archives = () => ({
      [`${DATA}/pins-gb.pmtiles`]: pinsOnFirst(),
      [`${DATA}/green-gb.pmtiles`]: buildGreenArchive([]),
    });
    // Near opposite corners of START's square: one square, two positions about 450 m apart, far
    // enough that a box round the position would cross the park-scores grid or another tile.
    const { x, y } = cellOf(START);
    const corner = (f: number): LatLng => ({
      lng: (x + f) * GRID_LNG_DEG,
      lat: (y + f) * GRID_LAT_DEG,
    });
    const [sw, ne] = [corner(0.05), corner(0.95)];
    expect(cellOf(sw)).toEqual(cellOf(START));
    expect(cellOf(ne)).toEqual(cellOf(START));
    const readsFrom = async (start: LatLng) => {
      clearAreaContextCache();
      clearTileCaches();
      clearDogDataCache();
      dataArchives = archives();
      reads = [];
      replies.push({ candidates: [good(0), good(1), good(2)] });
      const { result, unmount } = renderHook(() => useLoops({ ...QUERY, start }));
      expect((await settle(result)).status).toBe('ready');
      unmount();
      return [...new Set(reads)].sort();
    };
    const here = await readsFrom(sw);
    const there = await readsFrom(ne);
    expect(here.some((r) => r.includes('/park-scores?bbox='))).toBe(true);
    expect(here.some((r) => r.startsWith(`${DATA}/`))).toBe(true);
    expect(there).toEqual(here);
  });

  it('shows loops with no pins when nothing is configured, and makes no data requests', async () => {
    replies.push({ candidates: [good(0), good(1), good(2)] });
    const { result } = renderHook(() => useLoops(QUERY));
    const state = await settle(result);
    expect(state.status).toBe('ready');
    if (state.status !== 'ready') return;
    expect(state.loops.every((l) => l.pins.length === 0)).toBe(true);
    expect(dataRequests).toEqual([]);
  });

  it('still shows loops when the data path fails (a 404, offline): the same as no pins', async () => {
    localStorage.setItem(DATA_BASE_STORAGE_KEY, DATA);
    replies.push({ candidates: [good(0), good(1), good(2)] });
    const { result } = renderHook(() => useLoops(QUERY));
    const state = await settle(result);
    expect(state.status).toBe('ready');
    if (state.status !== 'ready') return;
    expect(state.loops.every((l) => l.pins.length === 0)).toBe(true);
  });

  it('counts OS Greenspace (the dog-data green) towards a loop that the basemap calls grey', async () => {
    localStorage.setItem(DATA_BASE_STORAGE_KEY, DATA);
    const ring = [m(2500, -500), m(6000, -500), m(6000, 1500), m(2500, 1500), m(2500, -500)];
    dataArchives = {
      [`${DATA}/pins-gb.pmtiles`]: buildPinsArchive([]),
      [`${DATA}/green-gb.pmtiles`]: buildGreenArchive([
        { parkId: 'os:{GUID}', kind: 'public_park_or_garden', source: 'os', ring },
      ]),
    };
    replies.push({ candidates: [grey(0), grey(1), grey(2)] });
    const { result } = renderHook(() => useLoops(QUERY));
    const state = await settle(result);
    expect(state.status).toBe('ready');
    if (state.status !== 'ready') return;
    expect(state.loops).toHaveLength(3);
    expect(state.loops.every((l) => l.greenShare > 0.8)).toBe(true);
  });
});
