import { describe, expect, it } from 'vitest';
import {
  escapeXml,
  gpxFileName,
  gpxSegments,
  gpxTime,
  walksToGpx,
  walkToGpx,
  type GpxPoint,
  type GpxWalk,
} from './gpx';

const T0 = Date.UTC(2026, 9, 29, 8, 15, 0);
const pt = (i: number, extra: Partial<GpxPoint> = {}): GpxPoint => ({
  lat: 51.46 + i * 0.0001,
  lng: -0.147 + i * 0.0001,
  t: T0 + i * 1000,
  ...extra,
});
const walk = (over: Partial<GpxWalk> = {}): GpxWalk => ({
  name: 'Clapham Common loop',
  startedAt: T0,
  track: [pt(0), pt(1), pt(2)],
  ...over,
});
const count = (text: string, needle: string) => text.split(needle).length - 1;

describe('escapeXml', () => {
  it('escapes the five XML characters', () => {
    expect(escapeXml(`Tom & Jerry's <"loop">`)).toBe(
      'Tom &amp; Jerry&apos;s &lt;&quot;loop&quot;&gt;',
    );
  });

  it('drops characters XML 1.0 cannot hold, and keeps tabs, newlines and accents', () => {
    expect(escapeXml('a\u0000b\u0008c\u000Bd￾e')).toBe('abcde');
    expect(escapeXml('Café\tpark\n')).toBe('Café\tpark\n');
  });
});

describe('gpxTime', () => {
  it('writes UTC ISO 8601, without .000 and with real milliseconds', () => {
    expect(gpxTime(T0)).toBe('2026-10-29T08:15:00Z');
    expect(gpxTime(T0 + 250)).toBe('2026-10-29T08:15:00.250Z');
  });

  it('gives nothing for a time that is not a date', () => {
    expect(gpxTime(Number.NaN)).toBeUndefined();
    expect(gpxTime(Number.POSITIVE_INFINITY)).toBeUndefined();
    expect(gpxTime(8.64e15 + 1)).toBeUndefined();
  });
});

describe('walkToGpx', () => {
  const gpx = walkToGpx(walk(), { exportedAt: T0 + 3_600_000 });

  it('is a GPX 1.1 document with the XML declaration and namespace', () => {
    expect(
      gpx.startsWith(
        '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Offlead"',
      ),
    ).toBe(true);
    expect(gpx).toContain('xmlns="http://www.topografix.com/GPX/1/1"');
    expect(gpx.endsWith('</gpx>\n')).toBe(true);
  });

  it('has one track with the name, the start in <desc>, one segment and a time per point', () => {
    expect(count(gpx, '<trk>')).toBe(1);
    expect(gpx).toContain('<name>Clapham Common loop</name>');
    expect(gpx).toContain('<desc>Walk started 2026-10-29T08:15:00Z</desc>');
    expect(count(gpx, '<trkseg>')).toBe(1);
    expect(count(gpx, '<trkpt ')).toBe(3);
    expect(gpx).toContain(
      '<trkpt lat="51.46" lon="-0.147"><time>2026-10-29T08:15:00Z</time></trkpt>',
    );
    expect(gpx).toContain('<time>2026-10-29T08:15:02Z</time>');
  });

  it('puts the time the file was made in the metadata', () => {
    expect(gpx).toContain('<metadata><time>2026-10-29T09:15:00Z</time></metadata>');
  });

  it('writes <ele> only for points that have one, before <time>', () => {
    const out = walkToGpx(
      walk({ track: [pt(0, { ele: 12.345 }), pt(1), pt(2, { ele: Number.NaN })] }),
    );
    expect(count(out, '<ele>')).toBe(1);
    expect(out).toContain('<ele>12.35</ele><time>');
  });

  it('keeps coordinates to 7 places, with no exponent and no negative zero', () => {
    const out = walkToGpx(
      walk({
        track: [
          { lat: 1e-9, lng: -1e-9, t: T0 },
          { lat: -33.8688123456, lng: 151.2093, t: T0 + 1 },
        ],
      }),
    );
    expect(out).toContain('lat="0" lon="0"');
    expect(out).toContain('lat="-33.8688123" lon="151.2093"');
    expect(out).not.toMatch(/e-\d/);
  });

  it('escapes a name that has markup in it', () => {
    const out = walkToGpx(walk({ name: 'Bob\'s <b>&</b> "loop"' }));
    expect(out).toContain('<name>Bob&apos;s &lt;b&gt;&amp;&lt;/b&gt; &quot;loop&quot;</name>');
    expect(out).not.toContain('<b>');
  });

  it('skips points with a bad position or time, and keeps the rest', () => {
    const out = walkToGpx(
      walk({
        track: [
          pt(0),
          { lat: Number.NaN, lng: 0, t: T0 + 1 },
          { lat: 91, lng: 0, t: T0 + 2 },
          { lat: 0, lng: 181, t: T0 + 3 },
          { lat: 0, lng: 0, t: Number.NaN },
          pt(5),
        ],
      }),
    );
    expect(count(out, '<trkpt ')).toBe(2);
  });

  it('writes a walk with no track (or no track field) as a track with no segments', () => {
    for (const w of [walk({ track: [] }), { name: 'Old walk', startedAt: T0 } as GpxWalk]) {
      const out = walkToGpx(w);
      expect(count(out, '<trk>')).toBe(1);
      expect(count(out, '<trkseg>')).toBe(0);
    }
  });

  it('does not touch the walk it is given', () => {
    const w = walk({ pauses: [{ from: T0 + 500, to: T0 + 1500 }] });
    const before = JSON.stringify(w);
    walkToGpx(w);
    expect(JSON.stringify(w)).toBe(before);
  });
});

describe('pauses', () => {
  const track = Array.from({ length: 10 }, (_, i) => pt(i));

  it('splits the walk into segments where it was paused', () => {
    // paused between the fix at 3 s and the fix at 6 s
    const segments = gpxSegments({ track, pauses: [{ from: T0 + 3500, to: T0 + 5500 }] });
    expect(segments.map((s) => s.length)).toEqual([4, 4]);
    expect(segments[0]![3]!.t).toBe(T0 + 3000);
    expect(segments[1]![0]!.t).toBe(T0 + 6000);
  });

  it('writes one <trkseg> per segment', () => {
    const out = walkToGpx(
      walk({
        track,
        pauses: [
          { from: T0 + 1500, to: T0 + 2500 },
          { from: T0 + 6500, to: T0 + 7500 },
        ],
      }),
    );
    expect(count(out, '<trkseg>')).toBe(3);
    expect(count(out, '</trkseg>')).toBe(3);
  });

  it('splits on a pause that falls between two fixes even when no fix was taken inside it', () => {
    const segments = gpxSegments({ track, pauses: [{ from: T0 + 4100, to: T0 + 4200 }] });
    expect(segments.map((s) => s.length)).toEqual([5, 5]);
  });

  it('drops a fix taken inside a pause, as the recorder does', () => {
    const segments = gpxSegments({ track, pauses: [{ from: T0 + 3000, to: T0 + 5000 }] });
    // fixes at 3 s and 4 s are inside [3 s, 5 s)
    expect(segments.map((s) => s.length)).toEqual([3, 5]);
    expect(segments.flat().some((p) => p.t === T0 + 3000 || p.t === T0 + 4000)).toBe(false);
  });

  it('ignores pauses before or after the track, and open or empty ones', () => {
    expect(
      gpxSegments({
        track,
        pauses: [
          { from: T0 - 5000, to: T0 - 1000 },
          { from: T0 + 20_000, to: T0 + 30_000 },
          { from: T0 + 5000, to: 0 },
          { from: T0 + 6000, to: T0 + 6000 },
        ],
      }),
    ).toHaveLength(1);
  });

  it('never makes an empty segment (pause at the start or the end, back to back pauses)', () => {
    const segments = gpxSegments({
      track,
      pauses: [
        { from: T0 - 1000, to: T0 + 1500 },
        { from: T0 + 4500, to: T0 + 5500 },
        { from: T0 + 5500, to: T0 + 6500 },
        { from: T0 + 8500, to: T0 + 20_000 },
      ],
    });
    expect(segments.every((s) => s.length > 0)).toBe(true);
    // fixes 0, 1, 5, 6 and 9 fall inside a pause; 2 to 4 and 7 to 8 remain, in two segments
    expect(segments.map((s) => s.length)).toEqual([3, 2]);
  });
});

describe('walksToGpx', () => {
  it('writes one <trk> per walk, in order, each with its own name', () => {
    const out = walksToGpx(
      [walk({ name: 'First' }), walk({ name: 'Second', startedAt: T0 + 86_400_000 })],
      { exportedAt: T0 },
    );
    expect(count(out, '<trk>')).toBe(2);
    expect(out.indexOf('<name>First</name>')).toBeLessThan(out.indexOf('<name>Second</name>'));
    expect(out).toContain('<desc>Walk started 2026-10-30T08:15:00Z</desc>');
  });

  it('is still a valid document for no walks', () => {
    const out = walksToGpx([], { exportedAt: T0 });
    expect(out).toContain('<metadata>');
    expect(out).not.toContain('<trk>');
    expect(out.endsWith('</gpx>\n')).toBe(true);
  });

  it('is well formed: every opened element is closed', () => {
    const out = walksToGpx([walk(), walk({ pauses: [{ from: T0 + 500, to: T0 + 1500 }] })]);
    for (const tag of ['trk', 'trkseg', 'trkpt', 'time', 'name', 'metadata']) {
      const opened = out.match(new RegExp(`<${tag}[ >]`, 'g'))?.length ?? 0;
      const closed = out.match(new RegExp(`</${tag}>`, 'g'))?.length ?? 0;
      expect(closed, tag).toBe(opened);
    }
  });
});

describe('waypoints (my places)', () => {
  const place = { name: 'Gate sticks', lat: 51.4612345, lng: -0.1478901, t: T0 };

  it('writes each place as a <wpt> with its time and name, before the tracks', () => {
    const out = walksToGpx([walk()], { exportedAt: T0, waypoints: [place] });
    expect(out).toContain(
      '<wpt lat="51.4612345" lon="-0.1478901"><time>2026-10-29T08:15:00Z</time><name>Gate sticks</name></wpt>',
    );
    expect(out.indexOf('<wpt ')).toBeGreaterThan(out.indexOf('</metadata>'));
    expect(out.indexOf('</wpt>')).toBeLessThan(out.indexOf('<trk>'));
  });

  it('escapes the name, keeps the order given, and leaves out a bad position', () => {
    const out = walksToGpx([], {
      exportedAt: T0,
      waypoints: [
        { name: 'Bins & <bags>', lat: 51.46, lng: -0.14 },
        { name: 'Nowhere', lat: 91, lng: 0 },
        { name: 'Cafe', lat: 51.47, lng: -0.15, t: Number.NaN },
      ],
    });
    expect(out).toContain('<name>Bins &amp; &lt;bags&gt;</name>');
    expect(out).not.toContain('Nowhere');
    expect(out).toContain('<wpt lat="51.47" lon="-0.15"><name>Cafe</name></wpt>');
    expect(out.indexOf('Bins')).toBeLessThan(out.indexOf('Cafe'));
    expect(count(out, '<wpt ')).toBe(2);
  });

  it('is unchanged when there are no waypoints', () => {
    expect(walksToGpx([walk()], { exportedAt: T0, waypoints: [] })).toBe(
      walksToGpx([walk()], { exportedAt: T0 }),
    );
  });
});

describe('gpxFileName', () => {
  it('names one walk or all of them by date', () => {
    expect(gpxFileName('walk', '2026-10-29')).toBe('offlead-walk-2026-10-29.gpx');
    expect(gpxFileName('walks', '2026-10-29')).toBe('offlead-walks-2026-10-29.gpx');
  });
});
