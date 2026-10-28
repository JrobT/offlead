import { describe, expect, it } from 'vitest';
import { scrubEvent, scrubString } from './scrub';
import { initSentry, sentryEnabled, sentryOptions } from './sentry';

const NEEDLES = ['51.4617', '51.46', '0.1385', '-0.1385', '0.138529'];
const dump = (v: unknown) => JSON.stringify(v);

describe('scrubString', () => {
  it.each([
    'start 51.461734, -0.138529 failed',
    'at [-0.138529, 51.461734]',
    'lat=51.461734&lng=-0.138529',
    '{"lat":51.461734,"lng":-0.138529}',
    'https://api.example/loops?lat=51.461734&lng=-0.138529#x',
    'fetch /geocode?q=SW4%200AA&near=51.4617,-0.1385',
  ])('removes positions from %j', (text) => {
    const out = scrubString(text);
    for (const n of NEEDLES) expect(out).not.toContain(n);
  });

  it('removes install hashes, uuids, park ids and loop ids', () => {
    const text = `${'ab'.repeat(32)} 3b0c6f0e-2f7a-4c1d-8e9b-5a6d7c8e9f01 osm:w1290065 os:{ABC-123} l_1abc9xyz2k`;
    const out = scrubString(text);
    expect(out).toBe('[id] [id] [id] [id] [id]');
  });

  it('removes map tile URLs and tile paths, which name the area', () => {
    const url = 'https://tiles.openfreemap.org/planet/20260101_001001_pt/14/8185/5448.pbf';
    expect(scrubString(`404 Not Found: ${url}`)).toBe('404 Not Found: [map-tile-url]');
    expect(scrubString('offlead-cache://tiles.openfreemap.org/planet/v/12/2045/1362.pbf')).toBe(
      '[map-tile-url]',
    );
    expect(scrubString('failed /14/8185/5448.pbf')).toBe('failed /[tile]');
    expect(scrubString('glyphs https://tiles.openfreemap.org/fonts/Noto%20Sans/0-255.pbf')).toBe(
      'glyphs [map-tile-url]',
    );
  });

  it('leaves ordinary text and short numbers alone', () => {
    expect(scrubString('TypeError: x is undefined at line 42, version 1.2.3, 12.5 km')).toBe(
      'TypeError: x is undefined at line 42, version 1.2.3, 12.5 km',
    );
  });
});

describe('scrubEvent numbers', () => {
  it('redacts bare coordinates but keeps integers, small decimals and timestamps', () => {
    const out = scrubEvent({
      extra: { x: 51.4617, y: -0.1234, n: 3, ms: 12.5, big: 1730123456.789 },
      timestamp: 1730123456.789,
    }) as { extra: Record<string, unknown>; timestamp: number };
    expect(out.extra).toEqual({
      x: '[position]',
      y: '[position]',
      n: 3,
      ms: 12.5,
      big: 1730123456.789,
    });
    expect(out.timestamp).toBe(1730123456.789);
  });
});

describe('scrubEvent', () => {
  const thrown = (() => {
    try {
      throw new Error('Could not route from 51.461734, -0.138529 for loop l_1abc9xyz2k');
    } catch (e) {
      return e as Error;
    }
  })();

  const event = {
    event_id: '0123456789abcdef0123456789abcdef',
    message: 'oops at 51.461734,-0.138529',
    exception: { values: [{ type: thrown.name, value: thrown.message }] },
    user: { id: 'abc', ip_address: '1.2.3.4' },
    server_name: 'phone',
    request: {
      url: 'https://app.offlead.test/walk?lat=51.461734&lng=-0.138529',
      headers: { 'User-Agent': 'x' },
      cookies: { a: 'b' },
      data: '{"lat":51.461734}',
      query_string: 'lat=51.461734',
    },
    extra: {
      lat: 51.461734,
      lng: -0.138529,
      start: { lat: 51.461734, lng: -0.138529 },
      line: [
        [-0.138529, 51.461734],
        [-0.139, 51.462],
      ],
      coords: [-0.138529, 51.461734],
      installId: '3b0c6f0e-2f7a-4c1d-8e9b-5a6d7c8e9f01',
      parkId: 'osm:w1290065',
      geometry: '_p~iF~ps|U_ulLnnqC',
      durationSec: 1800,
    },
    breadcrumbs: [
      { category: 'fetch', data: { url: 'http://localhost:8787/loops?near=51.461734,-0.138529' } },
    ],
  };

  it('redacts positions, ids and personal fields from a thrown error report', () => {
    const out = scrubEvent(event);
    const text = dump(out);
    for (const n of NEEDLES) expect(text).not.toContain(n);
    expect(text).not.toContain('3b0c6f0e');
    expect(text).not.toContain('osm:w1290065');
    expect(text).not.toContain('l_1abc9xyz2k');
    expect(text).not.toContain('_p~iF');
    expect(out.user).toEqual({ ip_address: '0.0.0.0' }); // no id; a placeholder stops Sentry inferring the IP
    expect(out.server_name).toBeUndefined();
    expect(out.request).toEqual({ url: 'https://app.offlead.test/walk' });
    // What a developer needs survives.
    expect(out.exception.values[0]!.type).toBe('Error');
    expect(out.exception.values[0]!.value).toContain('Could not route from');
    expect(out.extra.durationSec).toBe(1800);
    expect(out.event_id).toBe(event.event_id);
    // And the input is not modified.
    expect(dump(event)).toContain('51.461734');
  });

  it('survives cycles and very deep objects', () => {
    const a: Record<string, unknown> = { note: 'x' };
    a.self = a;
    expect(() => scrubEvent(a)).not.toThrow();
    let deep: Record<string, unknown> = { v: 'end 51.461734,-0.138529' };
    for (let i = 0; i < 40; i++) deep = { child: deep };
    expect(dump(scrubEvent(deep))).not.toContain('51.46');
  });
});

describe('Sentry config', () => {
  it('is off without a DSN: init does nothing and reports false', async () => {
    expect(sentryEnabled(undefined)).toBe(false);
    expect(sentryEnabled('   ')).toBe(false);
    expect(sentryEnabled('https://key@o0.ingest.sentry.io/1')).toBe(true);
    expect(await initSentry({ dsn: undefined })).toBe(false);
    expect(await initSentry({ dsn: '' })).toBe(false);
  });

  it('runs beforeSend and beforeBreadcrumb through the scrubber, with no PII or tracing', () => {
    const o = sentryOptions({ dsn: 'https://key@o0.ingest.sentry.io/1', release: '1.0.0' });
    expect(o.sendDefaultPii).toBe(false);
    expect(o.tracesSampleRate).toBe(0);
    const sent = o.beforeSend({ message: 'at 51.461734,-0.138529', user: { id: '1' } });
    expect(dump(sent)).not.toContain('51.46');
    expect(sent).toHaveProperty('user', { ip_address: '0.0.0.0' });
    const crumb = o.beforeBreadcrumb({ message: 'GET /x?lat=51.461734&lng=-0.138529' });
    expect(dump(crumb)).not.toContain('51.46');
  });
});
