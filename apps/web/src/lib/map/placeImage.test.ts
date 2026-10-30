import { MapPin } from '@phosphor-icons/react/dist/csr/MapPin';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  drawPlacePin,
  PLACE_GLYPH_PATH,
  PLACE_PIN_GLYPH,
  PLACE_PIN_PIXEL_RATIO,
  PLACE_PIN_RING,
  PLACE_PIN_SIZE,
  readPlaceTokens,
} from './placeImage';

afterEach(() => vi.restoreAllMocks());

const tokens = { fill: '#14532d', ring: '#ffffff', glyph: '#ffffff' };

describe('the place pin glyph', () => {
  it("is the regular-weight path of the installed Phosphor MapPin, so an update can't leave it behind", () => {
    const svg = renderToStaticMarkup(createElement(MapPin, { weight: 'regular' }));
    expect(svg).toContain(`d="${PLACE_GLYPH_PATH}"`);
  });
});

describe('drawPlacePin', () => {
  /** A canvas stand-in that records what is drawn (jsdom has no 2D context). */
  function stubCanvas() {
    const calls: [string, ...unknown[]][] = [];
    const record =
      (name: string) =>
      (...args: unknown[]) =>
        void calls.push([name, ...args]);
    const style: Record<string, unknown> = {};
    const ctx = {
      scale: record('scale'),
      beginPath: record('beginPath'),
      arc: record('arc'),
      fill: (...args: unknown[]) => calls.push(['fill', style.fillStyle, ...args]),
      save: record('save'),
      restore: record('restore'),
      translate: record('translate'),
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ width: w, height: h }),
      set fillStyle(v: string) {
        style.fillStyle = v;
      },
    };
    vi.stubGlobal(
      'Path2D',
      class {
        constructor(readonly d: string) {}
      },
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      ctx as unknown as CanvasRenderingContext2D,
    );
    return calls;
  }

  it('draws a 32 px primary disc inside a 2 px bg ring, with an 18 px on-primary pin, at 2x', () => {
    const calls = stubCanvas();
    const image = drawPlacePin(tokens);
    expect(image).toMatchObject({
      width: PLACE_PIN_SIZE * PLACE_PIN_PIXEL_RATIO,
      height: PLACE_PIN_SIZE * PLACE_PIN_PIXEL_RATIO,
    });
    expect([PLACE_PIN_SIZE, PLACE_PIN_RING, PLACE_PIN_GLYPH]).toEqual([32, 2, 18]);
    expect(calls).toContainEqual(['scale', 2, 2]);
    // The ring is the whole circle (radius 16), the disc sits 2 px inside it.
    expect(calls).toContainEqual(['arc', 16, 16, 16, 0, Math.PI * 2]);
    expect(calls).toContainEqual(['arc', 16, 16, 14, 0, Math.PI * 2]);
    expect(calls).toContainEqual(['fill', '#ffffff']);
    expect(calls).toContainEqual(['fill', '#14532d']);
    // The glyph: centred (16 - 9), scaled from Phosphor's 256 grid to 18.
    expect(calls).toContainEqual(['translate', 7, 7]);
    expect(calls).toContainEqual(['scale', 18 / 256, 18 / 256]);
  });

  it('draws again in the other theme’s colours', () => {
    const calls = stubCanvas();
    drawPlacePin({ fill: '#86dca8', ring: '#0c1410', glyph: '#0c1410' });
    expect(calls).toContainEqual(['fill', '#86dca8']);
    expect(calls).toContainEqual(['fill', '#0c1410']);
  });

  it('is null where there is no canvas', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(drawPlacePin(tokens)).toBeNull();
  });
});

describe('readPlaceTokens', () => {
  it('reads primary, bg and on-primary from the design tokens', () => {
    const root = document.createElement('div');
    root.style.setProperty('--ol-primary', ' #14532d ');
    root.style.setProperty('--ol-bg', '#ffffff');
    root.style.setProperty('--ol-on-primary', '#fefefe');
    document.body.append(root);
    expect(readPlaceTokens(root)).toEqual({ fill: '#14532d', ring: '#ffffff', glyph: '#fefefe' });
    root.remove();
  });

  it('says which token is missing', () => {
    expect(() => readPlaceTokens(document.createElement('div'))).toThrow('--ol-primary');
  });
});
