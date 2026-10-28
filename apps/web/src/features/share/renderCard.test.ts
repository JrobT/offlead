// Unit tests for the share card renderer's logic. The pixels themselves are
// checked against golden images in e2e/share-render.spec.ts (a real canvas);
// here a recording context shows exactly what the renderer draws.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { londonWalk, longLondonWalk } from './fixtures/londonWalk';
import {
  allowedCardStrings,
  cardText,
  fitLine,
  formatDate,
  formatDistance,
  formatTimeParts,
  lineLengthM,
  loadCardFonts,
  localDateStamp,
  renderCard,
  renderSticker,
  routePolyline,
  simplify,
  trimLine,
  type CardCanvas,
  type CardTokens,
  type Pt,
} from './renderCard';
import { CARD_LAYOUTS, CARD_STYLES, type ShareCardData } from './shareTypes';

const tokens: CardTokens = {
  bg: '#14532d',
  lip: '#0b3a1e',
  ink: '#ffffff',
  scrim: '#0c1410',
  outline: '#cbd7cf',
  scrimTop: '#0c1410',
  scrimTopAlpha: 0.65,
  fontDisplay: "'Nunito Variable', sans-serif",
  fontBody: "'Figtree Variable', sans-serif",
};

type Call = { name: string; args: unknown[]; font?: string };

/** A canvas whose 2D context records every call; text is measured at half its size per character. */
function recordingCanvas() {
  const calls: Call[] = [];
  const props: Record<string, unknown> = {};
  const ctx = new Proxy(props, {
    get(target, name: string) {
      if (name === 'measureText') {
        return (text: string) => {
          const size = Number(/(\d+(?:\.\d+)?)px/.exec(String(target.font))?.[1] ?? 16);
          return { width: text.length * size * 0.5 };
        };
      }
      if (name === 'createLinearGradient') {
        return (...args: unknown[]) => {
          calls.push({ name, args });
          return { addColorStop: () => undefined };
        };
      }
      if (name in target) return target[name];
      return (...args: unknown[]) => {
        calls.push({ name, args, font: String(target.font) });
      };
    },
    set(target, name: string, value) {
      target[name] = value;
      return true;
    },
  });
  const canvas = { width: 0, height: 0, getContext: () => ctx } as unknown as CardCanvas;
  return {
    canvas,
    calls,
    texts: () => calls.filter((c) => c.name === 'fillText').map((c) => String(c.args[0])),
  };
}

const fakePhoto = { width: 1600, height: 1200 } as unknown as ImageBitmap;

afterEach(() => vi.restoreAllMocks());

describe('text content', () => {
  it('formats the walk time as minutes, or hours and minutes', () => {
    expect(formatTimeParts(41 * 60 + 7)).toEqual([{ value: '41', unit: 'min' }]);
    expect(formatTimeParts(59 * 60 + 40)).toEqual([{ value: '1', unit: 'h' }]);
    expect(formatTimeParts(72 * 60 + 30)).toEqual([
      { value: '1', unit: 'h' },
      { value: '13', unit: 'min' },
    ]);
    expect(formatTimeParts(3600)).toEqual([{ value: '1', unit: 'h' }]);
    expect(formatTimeParts(0)).toEqual([{ value: '0', unit: 'min' }]);
  });

  it('formats distance in km or miles from the units argument', () => {
    expect(formatDistance(2912, 'km')).toEqual({ value: '2.9', unit: 'km' });
    expect(formatDistance(2912, 'mi')).toEqual({ value: '1.8', unit: 'mi' });
    expect(formatDistance(150_000, 'km').value).toBe('150');
  });

  it('formats the date in UK style, in the given time zone', () => {
    expect(formatDate(Date.UTC(2026, 9, 27, 23, 30), 'Europe/London')).toBe('27 Oct 2026');
    expect(formatDate(Date.UTC(2026, 9, 27, 23, 30), 'Asia/Tokyo')).toBe('28 Oct 2026');
  });

  it('builds steps and percent green', () => {
    const t = cardText(londonWalk, 'km', 'Europe/London');
    expect(t.steps).toEqual({ value: '4,512', unit: 'steps' });
    expect(t.green).toEqual({ value: '62%', unit: 'green' });
    expect(cardText({ ...londonWalk, greenShare: 1.4 }).green.value).toBe('100%');
  });
});

describe('fitLine (the route is an abstract line fitted to its own box)', () => {
  const rect = { x: 100, y: 200, w: 800, h: 600 };
  const bounds = (pts: Pt[]) => ({
    minX: Math.min(...pts.map((p) => p[0])),
    maxX: Math.max(...pts.map((p) => p[0])),
    minY: Math.min(...pts.map((p) => p[1])),
    maxY: Math.max(...pts.map((p) => p[1])),
  });

  it('keeps the line inside the rectangle, centred, touching the limiting side', () => {
    const pts = fitLine(londonWalk.line, rect);
    const b = bounds(pts);
    expect(b.minX).toBeGreaterThanOrEqual(rect.x - 1e-6);
    expect(b.maxX).toBeLessThanOrEqual(rect.x + rect.w + 1e-6);
    expect(b.minY).toBeGreaterThanOrEqual(rect.y - 1e-6);
    expect(b.maxY).toBeLessThanOrEqual(rect.y + rect.h + 1e-6);
    expect((b.minX + b.maxX) / 2).toBeCloseTo(rect.x + rect.w / 2, 0);
    expect((b.minY + b.maxY) / 2).toBeCloseTo(rect.y + rect.h / 2, 0);
    // The wide loop is limited by width.
    expect(b.maxX - b.minX).toBeCloseTo(rect.w, 0);
  });

  it('does not depend on where the route is (same shape anywhere on Earth)', () => {
    const moved = londonWalk.line.map(([lng, lat]) => [lng + 100, lat - 70] as [number, number]);
    // Different latitude changes the east-west scale, so compare an equator shift only.
    const shifted = londonWalk.line.map(([lng, lat]) => [lng + 40, lat] as [number, number]);
    const a = fitLine(shifted, rect);
    const b = fitLine(londonWalk.line, rect);
    expect(a).toHaveLength(b.length);
    a.forEach((p, i) => {
      expect(p[0]).toBeCloseTo((b[i] as Pt)[0], 4);
      expect(p[1]).toBeCloseTo((b[i] as Pt)[1], 4);
    });
    expect(fitLine(moved, rect).length).toBeGreaterThan(10);
  });

  it('respects an inset', () => {
    const b = bounds(fitLine(londonWalk.line, rect, 50));
    expect(b.minX).toBeGreaterThanOrEqual(rect.x + 50 - 1e-6);
    expect(b.maxX).toBeLessThanOrEqual(rect.x + rect.w - 50 + 1e-6);
  });

  it('handles empty, single-point and straight lines', () => {
    expect(fitLine([], rect)).toEqual([]);
    expect(fitLine([[-0.15, 51.46]], rect)).toEqual([[500, 500]]);
    const straight = fitLine(
      [
        [-0.15, 51.46],
        [-0.14, 51.46],
      ],
      rect,
    );
    expect(straight).toHaveLength(2);
    expect(straight[0]?.[1]).toBeCloseTo(500, 5);
    expect(straight[1]?.[1]).toBeCloseTo(500, 5);
  });

  it('thins very long tracks without losing the shape', () => {
    const dense = Array.from({ length: 20_000 }, (_, i) => {
      const t = (i / 20_000) * Math.PI * 2;
      return [-0.15 + 0.01 * Math.cos(t), 51.46 + 0.006 * Math.sin(t)] as [number, number];
    });
    const pts = fitLine(dense, rect);
    expect(pts.length).toBeLessThan(400);
    expect(pts.length).toBeGreaterThan(20);
  });

  it('simplify keeps the end points and the corner', () => {
    const out = simplify(
      [
        [0, 0],
        [5, 0.1],
        [10, 0],
        [10, 10],
      ],
      1,
    );
    expect(out[0]).toEqual([0, 0]);
    expect(out.at(-1)).toEqual([10, 10]);
    expect(out).toContainEqual([10, 0]);
  });
});

describe('privacy trim (the first and last 200 m of the route are never drawn)', () => {
  const total = lineLengthM(londonWalk.line);

  it('the test walk is long enough to trim (about 3 km)', () => {
    expect(total).toBeGreaterThan(2000);
  });

  it('cuts 200 m off each end', () => {
    const trimmed = trimLine(londonWalk.line, 200);
    expect(lineLengthM(trimmed)).toBeGreaterThan(total - 401);
    expect(lineLengthM(trimmed)).toBeLessThan(total - 399);
    expect(trimmed[0]).not.toEqual(londonWalk.line[0]);
    expect(trimmed.at(-1)).not.toEqual(londonWalk.line.at(-1));
    // Exactly 200 m from the start, measured along the original line.
    const first = trimmed[0] as [number, number];
    const before = londonWalk.line.filter((_, i, all) => lineLengthM(all.slice(0, i + 1)) < 200);
    expect(lineLengthM([...before, first])).toBeGreaterThan(199.9);
    expect(lineLengthM([...before, first])).toBeLessThan(200.1);
  });

  it('keeps no point within 200 m (along the walk) of either end', () => {
    const trimmed = trimLine(londonWalk.line, 200);
    const original = londonWalk.line;
    // Every kept original vertex is more than 200 m from both ends along the path.
    for (const point of trimmed.slice(1, -1)) {
      const at = original.findIndex((p) => p[0] === point[0] && p[1] === point[1]);
      expect(at).toBeGreaterThan(0);
      expect(lineLengthM(original.slice(0, at + 1))).toBeGreaterThan(200);
      expect(lineLengthM(original.slice(at))).toBeGreaterThan(200);
    }
  });

  it('is off when asked (0 m) and leaves a straight stub alone', () => {
    expect(trimLine(londonWalk.line, 0)).toBe(londonWalk.line);
    expect(trimLine([], 200)).toEqual([]);
    expect(trimLine([[0, 51]], 200)).toEqual([[0, 51]]);
  });

  it('trims a short walk by a quarter at each end, so its middle half remains', () => {
    // About 400 m due north.
    const short: ShareCardData['line'] = Array.from({ length: 41 }, (_, i) => [
      0,
      51 + i * 0.0000905,
    ]);
    const trimmed = trimLine(short, 200);
    expect(lineLengthM(trimmed)).toBeGreaterThan(lineLengthM(short) * 0.49);
    expect(lineLengthM(trimmed)).toBeLessThan(lineLengthM(short) * 0.51);
  });

  it('fits the trimmed line, so the drawn polyline starts and ends away from the real ends', () => {
    const rect = { x: 0, y: 0, w: 800, h: 600 };
    const fitted = routePolyline(londonWalk.line, rect, 20, 200);
    const untrimmed = routePolyline(londonWalk.line, rect, 20, 0);
    expect(fitted[0]).not.toEqual(untrimmed[0]);
    expect(fitted.at(-1)).not.toEqual(untrimmed.at(-1));
  });
});

describe('what a card draws', () => {
  it('draws the trimmed route and no start marker', async () => {
    const { canvas, calls } = recordingCanvas();
    await renderCard(londonWalk, { layout: 'route', style: 'graphic', canvas, tokens });
    // The only arcs are the two dots between the stats, never a start dot.
    expect(calls.filter((c) => c.name === 'arc')).toHaveLength(2);
    const drawnPath = calls
      .filter((c) => c.name === 'moveTo' || c.name === 'lineTo')
      .map((c) => c.args as number[]);
    // The first polyline starts at the trimmed route's first point, not the real start.
    const rect = { x: 90, y: 130, w: 900, h: 820 };
    const inset = 18 / 2 + 11 + 4;
    const expected = routePolyline(londonWalk.line, rect, inset, 200);
    const asDrawn = drawnPath.filter((p, i) => i > 0 && i <= expected.length);
    const first = drawnPath[0] as number[];
    expect(first[0]).toBeCloseTo((expected[0] as Pt)[0], 3);
    expect(first[1]).toBeCloseTo((expected[0] as Pt)[1], 3);
    expect(asDrawn.length).toBeGreaterThan(10);
    // With no trim the line starts somewhere else.
    const whole = recordingCanvas();
    await renderCard(londonWalk, {
      layout: 'route',
      style: 'graphic',
      canvas: whole.canvas,
      tokens,
      privacyTrimMeters: 0,
    });
    const wholeFirst = whole.calls
      .filter((c) => c.name === 'moveTo' || c.name === 'lineTo')
      .map((c) => c.args as number[])[0] as number[];
    expect(wholeFirst).not.toEqual(first);
  });

  it('trims the sticker route too', async () => {
    const trimmed = recordingCanvas();
    await renderSticker(londonWalk, { canvas: trimmed.canvas, tokens });
    const whole = recordingCanvas();
    await renderSticker(londonWalk, { canvas: whole.canvas, tokens, privacyTrimMeters: 0 });
    const firstOf = (r: ReturnType<typeof recordingCanvas>) =>
      r.calls.filter((c) => c.name === 'moveTo').map((c) => c.args as number[])[0];
    expect(firstOf(trimmed)).not.toEqual(firstOf(whole));
    expect(trimmed.calls.filter((c) => c.name === 'arc')).toHaveLength(2);
  });

  it('draws the stats line at 56 px or more, the date solid white at 40 px / 600', async () => {
    for (const layout of ['route', 'teemo'] as const) {
      const { canvas, calls } = recordingCanvas();
      await renderCard(londonWalk, { layout, style: 'photo', photo: fakePhoto, canvas, tokens });
      const stats = calls.find((c) => c.name === 'fillText' && String(c.args[0]).includes('km'));
      expect(Number(/(\d+(?:\.\d+)?)px/.exec(stats?.font ?? '')?.[1])).toBeGreaterThanOrEqual(56);
      const date = calls.find((c) => c.name === 'fillText' && c.args[0] === '27 Oct 2026');
      expect(date?.font).toMatch(/^600 40px/);
    }
  });

  it('puts the small Teemo bottom-right on Route and Stats alike (Teemo-hero differs)', async () => {
    // Teemo is drawn with Path2D (jsdom has none): the box is the translate
    // and scale just before his first path.
    vi.stubGlobal(
      'Path2D',
      class {
        constructor(public d: string) {}
      },
    );
    const teemoBox = async (layout: 'route' | 'stats' | 'teemo') => {
      const { canvas, calls } = recordingCanvas();
      await renderCard(londonWalk, { layout, style: 'photo', photo: fakePhoto, canvas, tokens });
      const scale = calls.findIndex((c) => c.name === 'scale');
      const [x = NaN, y = NaN] = calls[scale - 1]?.args as number[];
      const [k = NaN] = calls[scale]?.args as number[];
      const paths = calls.filter((c) => c.args[0] instanceof Path2D);
      return { x, y, size: k * 120, paths: paths.length };
    };
    const route = await teemoBox('route');
    const stats = await teemoBox('stats');
    const teemo = await teemoBox('teemo');
    // Right edge x = 990 on both small layouts, and the same size.
    expect(route.x + route.size).toBe(990);
    expect(stats.x + stats.size).toBe(990);
    expect(route.size).toBe(stats.size);
    expect(teemo.size).toBeGreaterThan(2 * route.size);
    // Drawn as paths (outline, then the art), never as an image.
    expect(route.paths).toBeGreaterThan(20);
    vi.unstubAllGlobals();
  });

  it('centres the graphic cards and the stats-hero in the safe area (250 to 1620)', async () => {
    const wordmarkY = async (layout: 'route' | 'stats' | 'teemo', style: 'graphic' | 'photo') => {
      const { canvas, calls } = recordingCanvas();
      await renderCard(londonWalk, { layout, style, photo: fakePhoto, canvas, tokens });
      const translate = calls.find((c) => c.name === 'translate');
      return (translate?.args as number[])[1] as number;
    };
    // Block heights: route 1330, stats 1215, teemo 1155; safe height 1370.
    expect(await wordmarkY('route', 'graphic')).toBeCloseTo(250 + (1370 - 1330) / 2);
    expect(await wordmarkY('teemo', 'graphic')).toBeCloseTo(250 + (1370 - 1155) / 2);
    expect(await wordmarkY('stats', 'graphic')).toBeCloseTo(250 + (1370 - 1215) / 2);
    expect(await wordmarkY('stats', 'photo')).toBeCloseTo(250 + (1370 - 1215) / 2);
    // Photo route and Teemo layouts stay near the top, text low on the gradient.
    expect(await wordmarkY('route', 'photo')).toBe(264);
  });

  it('the photo cards get a top scrim from the tokens', async () => {
    const { canvas, calls } = recordingCanvas();
    await renderCard(londonWalk, {
      layout: 'route',
      style: 'photo',
      photo: fakePhoto,
      canvas,
      tokens,
    });
    const top = calls
      .filter((c) => c.name === 'createLinearGradient')
      .find((c) => c.args[3] === 450);
    expect(top).toBeTruthy();
  });

  const combos = CARD_STYLES.flatMap((style) => CARD_LAYOUTS.map((layout) => ({ layout, style })));

  it.each(combos)(
    '$layout / $style: text is only the allowed fields',
    async ({ layout, style }) => {
      const { canvas, texts } = recordingCanvas();
      await renderCard(londonWalk, {
        layout,
        style,
        photo: fakePhoto,
        canvas,
        tokens,
        timeZone: 'Europe/London',
      });
      const allowed = allowedCardStrings(cardText(londonWalk, 'km', 'Europe/London'));
      const drawn = texts();
      expect(drawn.length).toBeGreaterThan(5);
      for (const text of drawn) expect(allowed, `unexpected text "${text}"`).toContain(text);
      // The fields the card must show.
      for (const must of ['offlead', '27 Oct 2026', '41', 'min']) {
        expect(drawn).toContain(must);
      }
      const joined = drawn.join(' ');
      expect(joined).toMatch(/2\.9/);
      expect(joined).toMatch(/4,512/);
      expect(joined).toMatch(/62%/);
    },
  );

  it('never draws a coordinate or a place name', async () => {
    for (const { layout, style } of combos) {
      const { canvas, texts } = recordingCanvas();
      await renderCard(londonWalk, { layout, style, photo: fakePhoto, canvas, tokens });
      for (const text of texts()) {
        expect(text).not.toMatch(/\d+\.\d{3,}/); // 51.4638, -0.1502
        expect(text).not.toMatch(/clapham|common|london/i);
      }
    }
    const { canvas, texts } = recordingCanvas();
    await renderSticker(londonWalk, { canvas, tokens });
    expect(texts().join(' ')).not.toMatch(/\d+\.\d{3,}|clapham|common|london/i);
  });

  it('draws images only for the user photo, and never uses strokeText', async () => {
    for (const { layout, style } of combos) {
      const { canvas, calls } = recordingCanvas();
      await renderCard(londonWalk, { layout, style, photo: fakePhoto, canvas, tokens });
      const images = calls.filter((c) => c.name === 'drawImage');
      expect(images).toHaveLength(style === 'photo' ? 1 : 0);
      if (images[0]) expect(images[0].args[0]).toBe(fakePhoto);
      expect(calls.some((c) => c.name === 'strokeText')).toBe(false);
    }
  });

  it('the photo style without a photo falls back to the graphic background', async () => {
    const { canvas, calls } = recordingCanvas();
    await renderCard(londonWalk, { layout: 'route', style: 'photo', canvas, tokens });
    expect(calls.some((c) => c.name === 'drawImage')).toBe(false);
  });

  it('renders at 1080 x 1920, the sticker at 1080 x 960', async () => {
    const card = recordingCanvas();
    await renderCard(londonWalk, {
      layout: 'stats',
      style: 'graphic',
      canvas: card.canvas,
      tokens,
    });
    expect([card.canvas.width, card.canvas.height]).toEqual([1080, 1920]);
    const sticker = recordingCanvas();
    await renderSticker(londonWalk, { canvas: sticker.canvas, tokens });
    expect([sticker.canvas.width, sticker.canvas.height]).toEqual([1080, 960]);
  });

  it('the sticker has no photo and no date, only the wordmark, stats and Teemo', async () => {
    vi.stubGlobal(
      'Path2D',
      class {
        constructor(public d: string) {}
      },
    );
    const { canvas, texts, calls } = recordingCanvas();
    await renderSticker(londonWalk, { canvas, tokens, timeZone: 'Europe/London' });
    expect(texts()).not.toContain('27 Oct 2026');
    expect(texts()).toContain('offlead');
    // Teemo is paths (his outline is stroked in share-outline), never an image.
    expect(calls.filter((c) => c.args[0] instanceof Path2D).length).toBeGreaterThan(20);
    expect(calls.some((c) => c.name === 'drawImage')).toBe(false);
    vi.unstubAllGlobals();
  });

  it('draws miles when asked, and hours for long walks', async () => {
    const { canvas, texts } = recordingCanvas();
    await renderCard(longLondonWalk, {
      layout: 'route',
      style: 'graphic',
      units: 'mi',
      canvas,
      tokens,
    });
    expect(texts()).toEqual(expect.arrayContaining(['1', 'h', '13', 'min', '3.9 mi']));
  });

  it('copes with an empty route', async () => {
    const empty: ShareCardData = { ...londonWalk, line: [] };
    const { canvas, texts } = recordingCanvas();
    await renderCard(empty, { layout: 'teemo', style: 'graphic', canvas, tokens });
    expect(texts()).toContain('offlead');
  });

  it('waits for the fonts before drawing', async () => {
    const order: string[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const fonts = {
      load: vi.fn(() => {
        order.push('load');
        return gate.then(() => []);
      }),
      ready: gate,
    };
    Object.defineProperty(document, 'fonts', { value: fonts, configurable: true });
    try {
      const { canvas, calls } = recordingCanvas();
      const done = renderCard(londonWalk, { layout: 'route', style: 'graphic', canvas, tokens });
      await Promise.resolve();
      expect(calls.some((c) => c.name === 'fillText')).toBe(false);
      release();
      await done;
      expect(fonts.load).toHaveBeenCalled();
      expect(order[0]).toBe('load');
      expect(calls.some((c) => c.name === 'fillText')).toBe(true);
    } finally {
      Reflect.deleteProperty(document, 'fonts');
    }
  });
});

describe('font loading', () => {
  const withFonts = async (fonts: unknown, run: () => Promise<void>) => {
    Object.defineProperty(document, 'fonts', { value: fonts, configurable: true });
    try {
      await run();
    } finally {
      Reflect.deleteProperty(document, 'fonts');
    }
  };

  it('gives up after the timeout and draws in the fallback fonts', async () => {
    const never = new Promise<never>(() => undefined);
    const fonts = { load: () => never, ready: never, check: () => false };
    await withFonts(fonts, async () => {
      const started = Date.now();
      expect(await loadCardFonts(tokens, 30)).toBe(false);
      expect(Date.now() - started).toBeLessThan(1000);
      // The card still draws.
      const { canvas, texts } = recordingCanvas();
      await renderCard(londonWalk, {
        layout: 'route',
        style: 'graphic',
        canvas,
        tokens: { ...tokens },
      });
      expect(texts()).toContain('offlead');
    });
  });

  it('survives a font load that throws', async () => {
    const fonts = {
      load: () => Promise.reject(new Error('network')),
      ready: Promise.resolve(),
      check: () => {
        throw new Error('bad font string');
      },
    };
    await withFonts(fonts, async () => {
      expect(await loadCardFonts(tokens, 30)).toBe(false);
    });
  });

  it('reports true once the three faces are available', async () => {
    const fonts = { load: async () => [], ready: Promise.resolve(), check: () => true };
    await withFonts(fonts, async () => {
      expect(await loadCardFonts(tokens)).toBe(true);
    });
  });
});

describe('file names', () => {
  it('uses the local date of the walk', () => {
    expect(localDateStamp(Date.UTC(2026, 9, 27, 23, 30), 'Europe/London')).toBe('2026-10-27');
    expect(localDateStamp(Date.UTC(2026, 9, 27, 23, 30), 'Asia/Tokyo')).toBe('2026-10-28');
  });
});

describe('the renderer source', () => {
  const source = readFileSync(path.join(import.meta.dirname, 'renderCard.ts'), 'utf8');

  it('has no network, tile or map code', () => {
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const banned of [
      /\bfetch\s*\(/,
      /XMLHttpRequest/,
      /new Image\b/,
      /WebSocket/,
      /sendBeacon/,
      /maplibre/i,
      /pmtiles/i,
      /openfreemap/i,
      /tile/i,
    ]) {
      expect(code, String(banned)).not.toMatch(banned);
    }
  });

  it('draws Teemo from the shared path data (ui/teemo), with no image or network', () => {
    expect(source).toMatch(/drawTeemo\(/);
    const teemo = readFileSync(
      path.join(import.meta.dirname, '../../ui/teemo/canvas.ts'),
      'utf8',
    ).replace(/^\s*\/\/.*$/gm, '');
    for (const banned of [/\bfetch\s*\(/, /new Image\b/, /drawImage/, /createImageBitmap/]) {
      expect(teemo, String(banned)).not.toMatch(banned);
    }
  });
});
