// Privacy guards (Task 30, docs/audits/privacy.md): cheap checks that the
// configuration keeps location history on the device and out of logs, and
// that nothing adds trackers. They read config files as text, like
// platform/android-logging.test.ts does for the Java sources.
//
// Tests marked `it.skip` or `it.todo` describe a gap from the audit (its id
// is in the name). They fail today; the fix turns them on.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { cellOf } from '@offlead/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deleteAllData } from '../features/settings/deleteAllData';
import { fetchParkScores } from '../features/loops/parkScores';
import { markReported, REPORTED_KEY } from '../features/summary/reportedToday';
import { loopsRequestBody } from '../features/loops/useLoops';
import { purgeStaleLoops } from './db/loops';
import { OffleadDB } from './db/schema';
import { sentryOptions } from './telemetry/sentry';
import { TILE_CACHE } from './map/tileCache';

const repo = path.resolve(import.meta.dirname, '../../../..');
const read = (file: string) => readFileSync(path.join(repo, file), 'utf8');

/** Every non-test source file under a directory, as { file, text }. */
function sources(dir: string): { file: string; text: string }[] {
  const out: { file: string; text: string }[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const full = path.join(d, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
        out.push({ file: path.relative(repo, full), text: readFileSync(full, 'utf8') });
      }
    }
  };
  walk(path.join(repo, dir));
  return out;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Worker and server logging config', () => {
  it('Workers Logs invocation logs stay off (they record full URLs and request metadata)', () => {
    // No [observability] block today: logs are not persisted. If one is
    // added, invocation logs must be off, because they would store
    // `/geocode?q=<postcode>` and `/park-scores?bbox=...` (PRIV-03).
    const toml = read('apps/worker/wrangler.toml');
    if (/^\s*\[(env\.\w+\.)?observability/m.test(toml)) {
      expect(toml).toMatch(/invocation_logs\s*=\s*false/);
    }
  });

  it('GraphHopper keeps no access log and logs no route requests', () => {
    const config = read('services/graphhopper/config.yml');
    expect(config).toMatch(/request_log:\s*\n\s*appenders:\s*\[\]/);
    expect(config).toMatch(/com\.graphhopper\.resources:\s*WARN/);
    expect(config).toMatch(/com\.graphhopper\.http:\s*WARN/);
  });
});

describe('Android', () => {
  const manifest = read('apps/web/android/app/src/main/AndroidManifest.xml');

  it('backs nothing up and transfers nothing to a new phone', () => {
    expect(manifest).toMatch(/android:allowBackup="false"/);
    expect(manifest).toMatch(/android:dataExtractionRules="@xml\/data_extraction_rules"/);
    expect(manifest).toMatch(/android:fullBackupContent="@xml\/backup_rules"/);
    const rules = read('apps/web/android/app/src/main/res/xml/data_extraction_rules.xml');
    for (const section of ['cloud-backup', 'device-transfer']) {
      const body = rules.split(`<${section}>`)[1]?.split(`</${section}>`)[0] ?? '';
      for (const domain of ['root', 'file', 'database', 'sharedpref', 'external']) {
        expect(body, `${section} ${domain}`).toContain(`domain="${domain}" path="."`);
      }
      expect(body).not.toContain('<include');
    }
  });

  it('never asks for background location and shares only the cache dir', () => {
    expect(manifest).toMatch(
      /android\.permission\.ACCESS_BACKGROUND_LOCATION"\s+tools:node="remove"/,
    );
    const paths = read('apps/web/android/app/src/main/res/xml/file_paths.xml');
    expect(paths).toContain('<cache-path');
    expect(paths).not.toMatch(/<(files|external|external-files|root)-path/);
  });

  // PRIV-10: Capacitor's default loggingBehavior ('debug') prints plugin
  // calls and results to logcat in debug builds, including
  // WalkRecorder.currentPosition's lat/lng.
  it('PRIV-10: the Capacitor bridge logs nothing', () => {
    expect(read('apps/web/capacitor.config.ts')).toMatch(/loggingBehavior:\s*'none'/);
  });
});

describe('no trackers', () => {
  it('index.html loads no third-party script, style or font', () => {
    const html = read('apps/web/index.html');
    expect(html).not.toMatch(/<script[^>]+src=["']?(https?:)?\/\//i);
    expect(html).not.toMatch(/<link[^>]+href=["']?(https?:)?\/\//i);
  });

  it('the app sets no cookies', () => {
    for (const { file, text } of sources('apps/web/src')) {
      expect(text, file).not.toMatch(/document\.cookie/);
    }
  });

  it('the app talks only to its Worker and OpenFreeMap', () => {
    // A new host is a new third party: add it to docs/audits/privacy.md and the
    // privacy policy first, then here.
    const allowed = new Set(['tiles.openfreemap.org', 'localhost']);
    for (const { file, text } of sources('apps/web/src')) {
      // Dev pages, spikes and build-time site code (sitemap, landing) make no app requests.
      if (/\/(dev|spike|site)\//.test(file)) continue;
      for (const [, host] of text.matchAll(/['"`]https?:\/\/([a-z0-9.-]+)/gi)) {
        // Links people tap (credits) are not requests the app makes.
        if (
          /openstreetmap\.org|openfreemap\.org$|openmaptiles\.org|protomaps\.com|w3\.org|sitemaps\.org/.test(
            host!,
          )
        )
          continue;
        expect(allowed.has(host!), `${file} calls ${host}`).toBe(true);
      }
    }
  });
});

describe('what leaves the device', () => {
  // PRIV-03: `GET /park-scores?bbox=` is a box centred on the start point
  // (often home) to 5 decimal places (about 1 m), in a URL. A box snapped
  // outwards to a coarse grid tells the Worker no more than "this area".
  it('PRIV-03: the park-scores box is snapped to a 0.01 degree grid', async () => {
    const fetchMock = vi.fn(async () => Response.json({ scores: [] }));
    vi.stubGlobal('fetch', fetchMock);
    // Synthetic values with many decimals; any box works.
    await fetchParkScores([-1.234567, 52.123457, -1.214567, 52.143457]);
    const url = new URL(String((fetchMock.mock.calls[0] as unknown[])[0]));
    for (const n of (url.searchParams.get('bbox') ?? '').split(',')) {
      expect(n).toMatch(/^-?\d+(\.\d{1,2})?$/);
    }
    // Grown outwards, never inwards: west and south down, east and north up.
    expect(url.searchParams.get('bbox')).toBe('-1.24,52.12,-1.21,52.15');
  });

  // PRIV-07, decision 67: POST /loops names the walker's ~500 m grid square and
  // nothing else about them: no position, no install id.
  it('PRIV-07: POST /loops sends the grid square, never the position or an install id', () => {
    // Synthetic point with many decimals. The behaviour through the hook is in useLoops.test.tsx.
    const start = { lat: 52.123457, lng: -1.234567 };
    const body = loopsRequestBody(start, 2000, [3, 1], '3b0c6f0e-2f7a-4c1d-8e9b-5a6d7c8e9f01');
    expect(body).toEqual({
      cell: cellOf(start),
      targetMeters: 2000,
      excludeSeeds: [1, 3],
      requestId: '3b0c6f0e-2f7a-4c1d-8e9b-5a6d7c8e9f01',
    });
    const text = JSON.stringify(body);
    for (const needle of ['52.1', '-1.2', 'lat', 'lng', 'start', 'install']) {
      expect(text, needle).not.toContain(needle);
    }
  });

  // Decision 67: no install id anywhere; the module that made the hash is gone.
  it('the app keeps and sends no install id or install hash', () => {
    for (const { file, text } of sources('apps/web/src')) {
      // The Sentry scrubber's deny-list still names the old fields (another change removes it),
      // and the settings store names the legacy field only to drop it from a stored row.
      if (/\/telemetry\/(scrub|sentry)|\/lib\/settings\.ts$/.test(file)) continue;
      expect(text, file).not.toMatch(/installHash|installId|install_id|install-id/i);
    }
  });

  // PRIV-06: the usage counters (no install id since decision 67, but a queue
  // kept on the device); under PECR that needs consent or, with the Data (Use
  // and Access) Act 2025 exemption, clear information and an easy way to say no.
  // Behaviour is tested in lib/telemetry/optout.test.ts and features/settings/settings.test.tsx.
  it('PRIV-06: Settings has a "Share anonymous usage counts" switch, and off sends nothing', async () => {
    const screen = read('apps/web/src/features/settings/SettingsScreen.tsx');
    const strings = read('apps/web/src/features/settings/settingsStrings.ts');
    expect(strings).toContain("usageLabel: 'Share anonymous usage counts'");
    expect(screen).toMatch(/setUsageCounts\(on\)/);
    // Off drops the batch before anything is sent.
    const telemetry = read('apps/web/src/lib/telemetry/index.ts');
    expect(telemetry).toMatch(/if \(!usageCounts\) return \{ kind: 'drop' \};[^]*doFetch\(/);
  });

  // PRIV-01: Sentry (T24, lib/telemetry) sends nothing that places or identifies the walker.
  describe('PRIV-01 Sentry', () => {
    const options = sentryOptions({ dsn: 'https://key@o0.ingest.sentry.io/1' });
    const LAT = '51.461734';
    const LNG = '0.138529';

    it('PRIV-01: Sentry beforeSend removes lat/lng, start, from, to, track, geometry and bbox', () => {
      const out = options.beforeSend({
        message: `route failed at ${LAT}, -${LNG}`,
        extra: {
          lat: Number(LAT),
          lng: -Number(LNG),
          start: { lat: Number(LAT), lng: -Number(LNG) },
          from: [-Number(LNG), Number(LAT)],
          to: { lat: Number(LAT), lng: -Number(LNG) },
          track: [{ lat: Number(LAT), lng: -Number(LNG), t: 1 }],
          geometry: '_p~iF~ps|U_ulLnnqC',
          bbox: [-0.15, 51.45, -0.12, 51.47],
          installId: '3b0c6f0e-2f7a-4c1d-8e9b-5a6d7c8e9f01',
          installHash: 'ab'.repeat(32),
        },
        exception: {
          values: [
            {
              type: 'Error',
              value: `404: https://tiles.openfreemap.org/planet/20260101_001001_pt/14/8185/5448.pbf`,
            },
          ],
        },
      });
      const text = JSON.stringify(out);
      for (const needle of [LAT, LNG, '_p~iF', '3b0c6f0e', 'abab', '51.45', '8185/5448']) {
        expect(text, needle).not.toContain(needle);
      }
      expect(out.exception.values[0]!.value).toContain('404');
    });

    it('PRIV-01: Sentry breadcrumbs keep no request URL query string (postcode, bbox)', () => {
      const fetchCrumb = (url: string) => ({ category: 'fetch', data: { method: 'GET', url } });
      const kept = options.beforeBreadcrumb(
        fetchCrumb('http://localhost:8787/loops?near=51.46,-0.13'),
      );
      expect(JSON.stringify(kept)).not.toContain('near=');
      // Location lookups and map tiles have no breadcrumb at all, nor does the console.
      for (const url of [
        'https://api.offlead.test/geocode?q=SW1A%201AA',
        'https://api.offlead.test/park-scores?bbox=-0.15,51.45,-0.12,51.47',
        'https://tiles.openfreemap.org/planet/x/14/8185/5448.pbf',
      ]) {
        expect(options.beforeBreadcrumb(fetchCrumb(url)), url).toBeNull();
      }
      expect(options.beforeBreadcrumb({ category: 'console', message: `at ${LAT}` })).toBeNull();
      // And a breadcrumb that reached the event some other way is filtered again at send time.
      const event = options.beforeSend({
        breadcrumbs: [
          fetchCrumb('https://api.offlead.test/geocode?q=SW1A%201AA'),
          { category: 'console', message: 'hi' },
          { category: 'ui.click', message: 'button.start' },
        ],
        request: { url: 'https://app.offlead.test/walk?postcode=SW1A1AA' },
      });
      expect(event.breadcrumbs).toEqual([{ category: 'ui.click', message: 'button.start' }]);
      expect(event.request).toEqual({ url: 'https://app.offlead.test/walk' });
    });

    it('PRIV-01: Sentry sends no IP, install id, install hash, screenshot or replay', () => {
      expect(options.sendDefaultPii).toBe(false);
      expect(options.tracesSampleRate).toBe(0);
      expect(options.replaysSessionSampleRate).toBe(0);
      expect(options.replaysOnErrorSampleRate).toBe(0);
      expect(options.attachScreenshot).toBe(false);
      expect(options.attachViewHierarchy).toBe(false);
      const out = options.beforeSend({
        user: { id: '1', ip_address: '203.0.113.7' },
        server_name: 'phone',
        tags: {},
        extra: { installId: 'x', installHash: 'y' },
      });
      expect(out).toHaveProperty('user', { ip_address: '0.0.0.0' }); // placeholder: Sentry must not infer the IP
      expect(JSON.stringify(out)).not.toContain('203.0.113.7');
      expect(out.extra).toEqual({ installId: '[redacted]', installHash: '[redacted]' });
    });
  });
});

describe('Delete all data', () => {
  // PRIV-04: the offline tile cache keeps up to 800 tile URLs whose z/x/y
  // trace the areas of past walks; "All your data is deleted" must cover it.
  it('PRIV-04: also empties the offline map tile cache', async () => {
    const deleted: string[] = [];
    vi.stubGlobal('caches', {
      delete: vi.fn(async (name: string) => {
        deleted.push(name);
        return true;
      }),
      keys: vi.fn(async () => [TILE_CACHE]),
      open: vi.fn(),
      has: vi.fn(async () => true),
      match: vi.fn(),
    });
    const db = new OffleadDB(`privacy-delete-${Date.now()}`);
    await deleteAllData(db, { list: async () => [], clear: async () => {} });
    expect(deleted).toContain(TILE_CACHE);
    db.close();
  });

  it('PRIV-04: also removes every other cache and the app keys in browser storage', async () => {
    const deleted: string[] = [];
    vi.stubGlobal('caches', {
      delete: vi.fn(async (name: string) => {
        deleted.push(name);
        return true;
      }),
      keys: vi.fn(async () => [TILE_CACHE, 'workbox-precache', 'other']),
    });
    localStorage.setItem('offlead.theme', 'dark');
    localStorage.setItem('offlead.telemetry.queue', '[]');
    markReported('osm:w4242'); // the parks reported today (decision 67)
    localStorage.setItem('unrelated', 'kept');
    sessionStorage.setItem('offlead.walking.used', '[]');
    const db = new OffleadDB(`privacy-delete-keys-${Date.now()}`);
    await deleteAllData(db, { list: async () => [], clear: async () => {} });
    expect(deleted.sort()).toEqual([TILE_CACHE, 'other', 'workbox-precache'].sort());
    expect(localStorage.getItem('offlead.theme')).toBeNull();
    expect(localStorage.getItem('offlead.telemetry.queue')).toBeNull();
    expect(localStorage.getItem(REPORTED_KEY)).toBeNull();
    expect(sessionStorage.getItem('offlead.walking.used')).toBeNull();
    expect(localStorage.getItem('unrelated')).toBe('kept');
    localStorage.clear();
    db.close();
  });

  it('PRIV-04: still deletes everything else, then reports it, when a cache cannot be deleted', async () => {
    vi.stubGlobal('caches', {
      delete: vi.fn(async () => {
        throw new Error('cache busy');
      }),
      keys: vi.fn(async () => [TILE_CACHE]),
    });
    const db = new OffleadDB(`privacy-delete-fail-${Date.now()}`);
    await db.walks.put({ id: 'w1' } as never);
    await expect(
      deleteAllData(db, { list: async () => [], clear: async () => {} }),
    ).rejects.toThrow('cache busy');
    expect(await db.walks.count()).toBe(0);
    db.close();
  });

  // PRIV-04, native half: the WebView's HTTP cache and `files/exports` are out of the page's
  // reach. The behaviour is tested in features/settings/deleteAllData.test.ts and the JVM test
  // ClearWebDataTest; this pins the native method to what it must clear.
  it('PRIV-04: the native plugin clears the WebView HTTP cache and both exports folders', () => {
    const java = read('apps/web/android/app/src/main/java/app/offlead/OffleadNativePlugin.java');
    const method = java.slice(java.indexOf('public void clearWebData'));
    expect(method).toMatch(/getWebView\(\)\.clearCache\(true\)/);
    expect(method).toMatch(/getFilesDir\(\), "exports"/);
    expect(method).toMatch(/getExternalFilesDir\(null\)[\s\S]*"exports"/);
    expect(read('apps/web/src/features/settings/deleteAllData.ts')).toMatch(
      /OffleadNative\.clearWebData\(\)/,
    );
  });

  // PRIV-05: SPEC §11 says loops not walked or favourited are purged after 7
  // days. Every loop shown is stored with its exact start point, and nothing
  // purges them.
  it('PRIV-05: loops older than 7 days that are neither walked nor favourited are purged', async () => {
    const db = new OffleadDB(`privacy-purge-${Date.now()}`);
    const now = Date.UTC(2026, 9, 28);
    const day = 86_400_000;
    const loop = (id: string, ageDays: number) =>
      ({ id, createdAt: now - ageDays * day, start: { lat: 52, lng: -1 } }) as never;
    await db.loops.bulkPut([
      loop('old-plain', 8),
      loop('old-walked', 30),
      loop('old-favourite', 30),
      loop('recent', 6),
    ]);
    await db.walks.put({ id: 'w1', loopId: 'old-walked', recording: true } as never);
    await db.favourites.put({ loopId: 'old-favourite', savedAt: 1 });
    expect(await purgeStaleLoops(db, now)).toBe(1);
    expect((await db.loops.toArray()).map((l) => l.id).sort()).toEqual([
      'old-favourite',
      'old-walked',
      'recent',
    ]);
    db.close();
  });

  // PRIV-09: Settings links to /privacy and /terms, which no route serves yet (T27).
  // The page content and behaviour are tested in legal/legal.test.tsx (in-app routes and the
  // static pages); this pins that Settings links to routes that exist.
  it('PRIV-09: /privacy and /terms render their pages in the app and on the web', () => {
    const routes = read('apps/web/src/app/routes.tsx');
    expect(routes).toMatch(/path=\{PRIVACY_PATH\}\s+element=\{<PrivacyPage/);
    expect(routes).toMatch(/path=\{TERMS_PATH\}\s+element=\{<TermsPage/);
    expect(read('apps/web/src/features/settings/paths.ts')).toMatch(
      /PRIVACY_PATH = '\/privacy'[\s\S]*TERMS_PATH = '\/terms'/,
    );
    expect(existsSync(path.join(repo, 'apps/web/src/legal/content.ts'))).toBe(true);
  });

  // PRIV-13: the Rive runtime (T25) fetches its WASM from a public CDN unless
  // told otherwise, which the host check above cannot see.
  it.todo('PRIV-13: the Rive WASM is served from the app, not a CDN');

  it('the audit file this suite points to exists', () => {
    expect(existsSync(path.join(repo, 'docs/audits/privacy.md'))).toBe(true);
  });
});
