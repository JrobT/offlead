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
  renderCard,
  renderSticker,
  simplify,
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
  fontDisplay: "'Nunito Variable', sans-serif",
  fontBody: "'Figtree Variable', sans-serif",
};

type Call = { name: string; args: unknown[] };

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
        calls.push({ name, args });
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

describe('what a card draws', () => {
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
      for (const must of ['offlead', '27 Oct 2026', '41', 'min', 'Teemo']) {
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

  it('renders at 1080 x 1920, the sticker at 1080 x 1240', async () => {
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
    expect([sticker.canvas.width, sticker.canvas.height]).toEqual([1080, 1240]);
  });

  it('the sticker has no photo and no date, only the wordmark, stats and Teemo slot', async () => {
    const { canvas, texts, calls } = recordingCanvas();
    await renderSticker(londonWalk, { canvas, tokens, timeZone: 'Europe/London' });
    expect(texts()).not.toContain('27 Oct 2026');
    expect(texts()).toContain('offlead');
    expect(texts()).toContain('Teemo');
    expect(calls.some((c) => c.name === 'drawImage')).toBe(false);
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

  it('draws no mascot art, only a labelled placeholder', () => {
    expect(source).toMatch(/Placeholder for Teemo/);
    expect(source).not.toMatch(/ellipse\(|bezierCurveTo\(/);
  });
});
