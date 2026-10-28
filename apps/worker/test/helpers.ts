import { afterEach, beforeEach, vi } from 'vitest';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env as workerEnv } from 'cloudflare:workers';
import type { Env } from '../src/env';
import { resetBreakers } from '../src/breaker';
import { resetFailOpenBudgets } from '../src/limits';
import { app } from '../src/index';
import { graphHopperLoop, loopBySeed } from './fixtures';

export const ORIGIN = 'http://localhost:5173';
export const SECRET = 'ors-test-key-7f3a9c2e1b'; // gitleaks:allow (test fixture, not a key)
export const GH_URL = 'https://gh.test';
export const GH_TOKEN = 'gh-test-token-55d0';
export const REPORTS_SECRET = 'reports-test-secret-1c8e4d';
export const LIMITS_SECRET = 'limits-test-secret-93ab07'; // gitleaks:allow (test fixture)
export const HASH = 'a'.repeat(64);
export const HASH_B = 'b'.repeat(64);

// A London start with distinctive digits, so a leak is easy to grep for.
export const LONDON = { lat: 51.461734, lng: -0.138529 };
// Real parks from the London slice in fixtures/parks-london.sql (pipeline/parks-export.ts output).
export const PARK = 'osm:r1290065'; // Clapham Common
export const PARK_NAME = 'Clapham Common';
export const PARK2 = 'osm:w191055767'; // Battersea Woods
export const COORD_NEEDLES = ['51.46', '0.1385', '0.138', '0.139', '51.462'];

/** Env with the real local D1; no per-minute limiters unless a test passes them. */
export function testEnv(overrides: Partial<Env> = {}): Env {
  return {
    ALLOWED_ORIGINS: ORIGIN,
    ORS_API_KEY: SECRET,
    DB: workerEnv.DB,
    REPORTS_SECRET,
    LIMITS_SECRET,
    ...overrides,
  };
}

/** Env that also has GraphHopper configured. */
export function ghEnv(overrides: Partial<Env> = {}): Env {
  return testEnv({ GRAPHHOPPER_URL: GH_URL, GRAPHHOPPER_TOKEN: GH_TOKEN, ...overrides });
}

export type UpstreamCall = {
  kind: 'ors' | 'graphhopper' | 'postcodes';
  url: string;
  headers: Headers;
  signal: AbortSignal | null | undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
};
export type Handler = (call: UpstreamCall) => Response | Promise<Response> | undefined;

export interface Harness {
  /** Every console line, as a string. */
  logs: string[];
  /** Every outbound request, by upstream. */
  calls: UpstreamCall[];
  /** The Cache API (real) all handlers use in this test. */
  cache: Cache;
  /** Replaces the upstream handlers. `undefined` from a handler means "use the default". */
  mock(handlers?: Partial<Record<UpstreamCall['kind'], Handler>>): void;
  callsOf(kind: UpstreamCall['kind']): UpstreamCall[];
}

export const seedOf = (call: UpstreamCall): number =>
  (call.body.options?.round_trip?.seed ?? call.body['round_trip.seed']) as number;
export const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

let cacheCounter = 0;

/**
 * Per-test setup, run inside workerd: a clean D1, a fresh (real) Cache API
 * namespace, closed breakers, console spies and an upstream `fetch` mock that
 * answers ORS, GraphHopper and postcodes.io from fixtures.
 */
export function useHarness(): Harness {
  const h: Harness = {
    logs: [],
    calls: [],
    cache: undefined as unknown as Cache,
    mock: () => {},
    callsOf: (kind) => h.calls.filter((c) => c.kind === kind),
  };

  h.mock = (handlers = {}) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
        const url = String(input);
        const kind: UpstreamCall['kind'] = url.includes('heigit')
          ? 'ors'
          : url.includes('postcodes')
            ? 'postcodes'
            : 'graphhopper';
        const call: UpstreamCall = {
          kind,
          url,
          headers: new Headers(init.headers),
          signal: init.signal,
          body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
        };
        h.calls.push(call);
        const custom = handlers[kind]?.(call);
        if (custom) return custom;
        if (kind === 'ors') {
          const fixture = loopBySeed[seedOf(call)];
          return fixture
            ? Response.json(fixture)
            : Response.json({ error: 'no fixture for seed' }, { status: 500 });
        }
        if (kind === 'graphhopper') return Response.json(graphHopperLoop(seedOf(call)));
        return Response.json({ status: 404, error: 'Postcode not found' }, { status: 404 });
      }),
    );
  };

  beforeEach(async () => {
    h.logs = [];
    h.calls = [];
    resetBreakers();
    resetFailOpenBudgets();
    // Counters, reports and events from an earlier test must not leak into this one.
    await workerEnv.DB.batch(
      [
        'limit_counters',
        'offlead_reports',
        'report_guards',
        'park_scores',
        'events_daily',
        'events_seen',
      ].map((table) => workerEnv.DB.prepare(`DELETE FROM ${table}`)),
    );
    h.cache = await caches.open(`test-${cacheCounter++}`);
    vi.stubGlobal('caches', { default: h.cache });
    h.mock();
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        h.logs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
      });
    }
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  return h;
}

/** Sends a request through the app with a real ExecutionContext, and waits for `waitUntil` work. */
export async function send(path: string, init: RequestInit = {}, e: Env = testEnv()) {
  const ctx = createExecutionContext();
  const res = await app.fetch(new Request(`https://worker.test${path}`, init), e, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

export function postJson(
  path: string,
  payload: unknown,
  e: Env = testEnv(),
  init: RequestInit = {},
) {
  return send(
    path,
    {
      method: 'POST',
      body: typeof payload === 'string' ? payload : JSON.stringify(payload),
      ...init,
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...init.headers },
    },
    e,
  );
}

export function get(path: string, e: Env = testEnv(), headers: Record<string, string> = {}) {
  return send(path, { headers: { Origin: ORIGIN, ...headers } }, e);
}

export const json = async <T = unknown>(res: Response) => (await res.json()) as T;

/** A Workers Rate Limiting binding stand-in that records keys and denies chosen ones. */
export function fakeLimiter(deny: (key: string) => boolean = () => false) {
  const keys: string[] = [];
  return {
    keys,
    binding: {
      limit: async ({ key }: { key: string }) => {
        keys.push(key);
        return { success: !deny(key) };
      },
    } as RateLimit,
  };
}

export async function rows<T = Record<string, unknown>>(sql: string, ...params: unknown[]) {
  const { results } = await workerEnv.DB.prepare(sql)
    .bind(...params)
    .all<T>();
  return results;
}

export async function countCache(cache: Cache, keys: Request[]): Promise<number> {
  let n = 0;
  for (const k of keys) if (await cache.match(k)) n++;
  return n;
}
