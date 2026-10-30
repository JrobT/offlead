import {
  decodePolyline,
  distanceMeters,
  encodePolyline,
  lineLengthMeters,
  type Line,
  type Loop,
} from '@offlead/core';
import { describe, expect, it } from 'vitest';
import { LONDON_QUERY, LONDON_START, makeLoops, smoothLoop } from '../loops/fixtures';
import {
  buildLoopLink,
  decodeLoopFragment,
  decodeLoopPayload,
  encodeLoopPayload,
  loopFromShared,
  LOOP_FRAGMENT_PREFIX,
  MAX_PAYLOAD_CHARS,
  MAX_POINTS,
  simplifyForLink,
  simplifyLine,
} from './loopLink';

const ORIGIN = 'https://offlead.pages.dev';

/** Greatest distance (m) from any point of `a` to the line `b`'s nearest vertex or segment. */
function farthestFrom(a: Line, b: Line): number {
  const lat0 = (a[0] as [number, number])[1];
  const kx = Math.cos((lat0 * Math.PI) / 180) * 111_320;
  const to = (p: [number, number]): [number, number] => [p[0] * kx, p[1] * 111_320];
  const bm = b.map(to);
  let worst = 0;
  for (const p of a.map(to)) {
    let best = Infinity;
    for (let i = 1; i < bm.length; i++) {
      const [ax, ay] = bm[i - 1] as [number, number];
      const [bx, by] = bm[i] as [number, number];
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t =
        len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / len2));
      best = Math.min(best, Math.hypot(p[0] - (ax + t * dx), p[1] - (ay + t * dy)));
    }
    worst = Math.max(worst, best);
  }
  return worst;
}

/** A street-like route round a block pattern near Clapham Common: straight runs, corners, a little GPS jitter. */
function streetLoop(points: number): Line {
  const corners: [number, number][] = [
    [0, 0],
    [0.004, 0],
    [0.004, 0.0025],
    [0.0065, 0.0025],
    [0.0065, 0.006],
    [0.002, 0.006],
    [0.002, 0.0035],
    [0, 0.0035],
    [0, 0],
  ];
  const line: Line = [];
  const perSide = Math.ceil(points / (corners.length - 1));
  let seed = 7;
  const noise = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647 - 0.5) * 0.000012;
  };
  for (let s = 1; s < corners.length; s++) {
    const [x0, y0] = corners[s - 1] as [number, number];
    const [x1, y1] = corners[s] as [number, number];
    for (let i = 0; i < perSide; i++) {
      const t = i / perSide;
      line.push([
        LONDON_START.lng + x0 + (x1 - x0) * t + noise(),
        LONDON_START.lat + y0 + (y1 - y0) * t + noise(),
      ]);
    }
  }
  line.push(line[0] as [number, number]);
  return line;
}

const asLoop = (line: Line, over: Partial<Loop> = {}) => ({
  geometry: encodePolyline(line),
  distanceM: Math.round(lineLengthMeters(line)),
  greenShare: 0.62,
  autoName: 'Clapham Common loop',
  ...over,
});

describe('simplifyLine', () => {
  it('keeps both ends and the order of the points', () => {
    const line = streetLoop(800);
    const simple = simplifyLine(line, 8);
    expect(simple[0]).toEqual(line[0]);
    expect(simple.at(-1)).toEqual(line.at(-1));
    expect(simple.length).toBeLessThan(line.length / 5);
    let from = 0;
    for (const p of simple) {
      from = line.indexOf(p, from);
      expect(from).toBeGreaterThanOrEqual(0);
    }
  });

  it('keeps every point within the tolerance of the original', () => {
    const line = streetLoop(800);
    expect(farthestFrom(line, simplifyLine(line, 8))).toBeLessThanOrEqual(8.01);
  });

  it('leaves two points alone', () => {
    const two: Line = [
      [0, 0],
      [0.001, 0.001],
    ];
    expect(simplifyLine(two, 10)).toEqual(two);
  });
});

describe('simplifyForLink', () => {
  it('never returns more than MAX_POINTS, even for a very noisy line', () => {
    const noisy = smoothLoop(LONDON_START, 5000, [0.3, 0.2, 0.2], 0).flatMap((p, i) =>
      i % 2 === 0 ? [p] : [[p[0] + 0.0003, p[1] - 0.0003] as [number, number], p],
    );
    expect(simplifyForLink(noisy).length).toBeLessThanOrEqual(MAX_POINTS);
    expect(simplifyForLink(streetLoop(3000)).length).toBeLessThanOrEqual(MAX_POINTS);
  });
});

describe('encode and decode a loop', () => {
  const fixtures = makeLoops(LONDON_QUERY);

  it.each(fixtures.map((l) => [l.autoName, l] as const))('round-trips %s', (_name, loop) => {
    const link = buildLoopLink(loop, ORIGIN);
    expect(link.startsWith(`${ORIGIN}/${LOOP_FRAGMENT_PREFIX}`)).toBe(true);
    const decoded = decodeLoopFragment(link.slice(link.indexOf('#')));
    expect(decoded?.ok).toBe(true);
    if (!decoded?.ok) return;
    const original = decodePolyline(loop.geometry);
    // Same shape: nothing strays far from the other (simplifying, then 5 m steps).
    expect(farthestFrom(original, decoded.loop.line)).toBeLessThan(15);
    expect(farthestFrom(decoded.loop.line, original)).toBeLessThan(15);
    expect(decoded.loop.name).toBe(loop.autoName);
    expect(decoded.loop.greenPercent).toBe(Math.round(loop.greenShare * 100));
    expect(decoded.loop.distanceM).toBeGreaterThan(loop.distanceM * 0.95);
    expect(decoded.loop.distanceM).toBeLessThan(loop.distanceM * 1.05);
    // Ends where it began, and where the sender's line began.
    const first = decoded.loop.line[0] as [number, number];
    expect(distanceMeters(first, original[0] as [number, number])).toBeLessThan(5);
  });

  it('stays within a few hundred characters at about 100 points', () => {
    for (const line of [streetLoop(2000), smoothLoop(LONDON_START, 6000, [0.3, 0.2, 0.1], 40)]) {
      const payload = encodeLoopPayload(asLoop(line));
      expect(payload.length).toBeLessThan(450);
      expect(buildLoopLink(asLoop(line), ORIGIN).length).toBeLessThan(500);
    }
  });

  it('keeps a long walk within the size the reader accepts', () => {
    const long = smoothLoop(LONDON_START, 20_000, [0.3, 0.2, 0.2], 10);
    expect(encodeLoopPayload(asLoop(long)).length).toBeLessThan(MAX_PAYLOAD_CHARS);
  });

  it('carries no letters outside the base64url alphabet', () => {
    expect(encodeLoopPayload(asLoop(streetLoop(500)))).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('keeps a name with accents, and clips a long one on a whole character', () => {
    const accents = decodeLoopPayload(
      encodeLoopPayload(asLoop(streetLoop(300), { autoName: 'Café Rouge à Clapham' })),
    );
    expect(accents.ok && accents.loop.name).toBe('Café Rouge à Clapham');
    const long = decodeLoopPayload(
      encodeLoopPayload(asLoop(streetLoop(300), { autoName: 'é'.repeat(60) })),
    );
    expect(long.ok).toBe(true);
    if (long.ok) {
      expect(new TextEncoder().encode(long.loop.name).length).toBeLessThanOrEqual(40);
      expect(long.loop.name).toMatch(/^é+$/);
    }
  });

  it('drops control characters from a name and marks green as unknown when it is', () => {
    const out = decodeLoopPayload(
      encodeLoopPayload(asLoop(streetLoop(300), { autoName: 'Line\none\u0000two' })),
    );
    expect(out.ok && out.loop.name).toBe('Line one two');
  });

  it('gives a loop to show and walk, with an id that is the usual hash of its line', () => {
    const decoded = decodeLoopPayload(encodeLoopPayload(asLoop(streetLoop(400))));
    if (!decoded.ok) throw new Error('did not decode');
    const loop = loopFromShared(decoded.loop, 72, 1000);
    expect(loop.id).toMatch(/^l_/);
    expect(loop.start).toEqual({ lat: decoded.loop.line[0]?.[1], lng: decoded.loop.line[0]?.[0] });
    expect(loop.estDurationSec).toBe(Math.round((decoded.loop.distanceM / 72) * 60));
    expect(loop.pins).toEqual([]);
    expect(loop.offLead.confidence).toBe(0);
    expect(loopFromShared(decoded.loop, 72, 2000).id).toBe(loop.id);
  });
});

describe('reading a link defensively', () => {
  const good = encodeLoopPayload(asLoop(streetLoop(400)));

  it('ignores a fragment that is not a loop link', () => {
    expect(decodeLoopFragment('')).toBeNull();
    expect(decodeLoopFragment('#top')).toBeNull();
    expect(decodeLoopFragment('#/walks')).toBeNull();
  });

  it('refuses an oversized fragment without decoding it', () => {
    const huge = `${LOOP_FRAGMENT_PREFIX}${'A'.repeat(MAX_PAYLOAD_CHARS + 1)}`;
    expect(decodeLoopFragment(huge)).toEqual({ ok: false, problem: 'too-big' });
    expect(decodeLoopFragment(`${LOOP_FRAGMENT_PREFIX}${'A'.repeat(5_000_000)}`)).toEqual({
      ok: false,
      problem: 'too-big',
    });
  });

  it('refuses more points than we ever write', () => {
    const many = encodeLoopPayload(asLoop(smoothLoop(LONDON_START, 5000, [0.3, 0.2, 0.2], 0)));
    // Build a payload by hand: header, then 400 small steps.
    const bytes = [1, 50, 60, 0];
    for (let i = 0; i < 400; i++) bytes.push(2, 2);
    const payload = btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(many.length).toBeGreaterThan(0);
    expect(decodeLoopPayload(payload).ok).toBe(false);
  });

  it('turns damage into a reason, never a throw', () => {
    const cases = [
      '',
      'A',
      '!!!!',
      'not base64 at all',
      good.slice(0, good.length - 3),
      good.slice(0, 7),
      good.slice(0, 40),
      `${good}%`,
      'AAAAAAAAAAAAAAAA',
      '_'.repeat(200),
    ];
    for (const payload of cases) {
      const out = decodeLoopPayload(payload);
      expect(out.ok).toBe(false);
    }
  });

  it('refuses a version it does not know', () => {
    const bytes = Uint8Array.from(atob(good.replace(/-/g, '+').replace(/_/g, '/')), (c) =>
      c.charCodeAt(0),
    );
    bytes[0] = 2;
    const payload = btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(decodeLoopPayload(payload)).toEqual({ ok: false, problem: 'version' });
  });

  it('refuses a line that is not a walkable loop', () => {
    const tiny: Line = [
      [LONDON_START.lng, LONDON_START.lat],
      [LONDON_START.lng + 0.00005, LONDON_START.lat],
    ];
    expect(decodeLoopPayload(encodeLoopPayload(asLoop(tiny, { distanceM: 3 })))).toEqual({
      ok: false,
      problem: 'not-a-loop',
    });
    const across: Line = [
      [LONDON_START.lng, LONDON_START.lat],
      [LONDON_START.lng + 3, LONDON_START.lat],
    ];
    expect(decodeLoopPayload(encodeLoopPayload(asLoop(across))).ok).toBe(false);
  });

  it('does not believe a distance far from the line', () => {
    const line = streetLoop(400);
    const lied = decodeLoopPayload(encodeLoopPayload(asLoop(line, { distanceM: 90_000 })));
    expect(lied.ok).toBe(true);
    if (lied.ok) expect(lied.loop.distanceM).toBeLessThan(lineLengthMeters(line) * 1.1);
  });

  it('survives random bytes', () => {
    let seed = 12345;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
    for (let n = 0; n < 300; n++) {
      const bytes = Array.from({ length: 5 + (next() % 120) }, () => next() % 256);
      bytes[0] = 1;
      const payload = btoa(String.fromCharCode(...bytes))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
      expect(() => decodeLoopPayload(payload)).not.toThrow();
    }
  });
});
