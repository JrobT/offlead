import { Bag } from '@phosphor-icons/react/dist/csr/Bag';
import { BeerStein } from '@phosphor-icons/react/dist/csr/BeerStein';
import { Coffee } from '@phosphor-icons/react/dist/csr/Coffee';
import { Drop } from '@phosphor-icons/react/dist/csr/Drop';
import { PawPrint } from '@phosphor-icons/react/dist/csr/PawPrint';
import { Stethoscope } from '@phosphor-icons/react/dist/csr/Stethoscope';
import { Trash } from '@phosphor-icons/react/dist/csr/Trash';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  drawPin,
  PIN_GLYPH,
  PIN_GLYPHS,
  PIN_PIXEL_RATIO,
  PIN_RING,
  PIN_SIZE,
  pinImageId,
  SHOWN_PIN_TYPES,
} from './pinImages';

afterEach(() => vi.restoreAllMocks());

const ICONS: Record<string, ComponentType<{ weight: 'regular' }>> = {
  Drop,
  Trash,
  PawPrint,
  BeerStein,
  Stethoscope,
  Coffee,
  Bag,
};

describe('pin glyphs (DESIGN.md §7)', () => {
  it('has the seven types: Drop, Trash, PawPrint, BeerStein, and Stethoscope, Coffee, Bag', () => {
    expect([...SHOWN_PIN_TYPES].sort()).toEqual([
      'bag_dispenser',
      'dog_bin',
      'dog_cafe',
      'dog_park',
      'dog_pub',
      'vet',
      'water',
    ]);
    expect(PIN_GLYPHS.water.icon).toBe('Drop');
    expect(PIN_GLYPHS.dog_bin.icon).toBe('Trash');
    expect(PIN_GLYPHS.dog_park.icon).toBe('PawPrint');
    expect(PIN_GLYPHS.dog_pub.icon).toBe('BeerStein');
    expect(PIN_GLYPHS.vet.icon).toBe('Stethoscope');
    expect(PIN_GLYPHS.dog_cafe.icon).toBe('Coffee');
    expect(PIN_GLYPHS.bag_dispenser.icon).toBe('Bag');
    expect(pinImageId('water')).toBe('offlead-pin-water');
  });

  it("are the regular-weight paths of the installed Phosphor icons, so an update can't leave them behind", () => {
    for (const type of SHOWN_PIN_TYPES) {
      const { icon, path } = PIN_GLYPHS[type];
      const svg = renderToStaticMarkup(createElement(ICONS[icon]!, { weight: 'regular' }));
      expect(svg, icon).toContain(`d="${path}"`);
    }
  });
});

describe('drawPin', () => {
  const tokens = { bg: '#ffffff', ring: '#768a7d', glyph: '#122117' };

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
      stroke: () => calls.push(['stroke', style.strokeStyle, style.lineWidth]),
      save: record('save'),
      restore: record('restore'),
      translate: record('translate'),
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ width: w, height: h }),
      set fillStyle(v: string) {
        style.fillStyle = v;
      },
      set strokeStyle(v: string) {
        style.strokeStyle = v;
      },
      set lineWidth(v: number) {
        style.lineWidth = v;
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

  it('draws a 28 px bg disc with a 1.5 px border-strong ring and a 16 px glyph in text, at 2x', () => {
    const calls = stubCanvas();
    const image = drawPin('dog_park', tokens);
    expect(image).toMatchObject({
      width: PIN_SIZE * PIN_PIXEL_RATIO,
      height: PIN_SIZE * PIN_PIXEL_RATIO,
    });
    expect(PIN_SIZE).toBe(28);
    expect(PIN_RING).toBe(1.5);
    expect(PIN_GLYPH).toBe(16);
    expect(calls).toContainEqual(['scale', 2, 2]);
    // The ring is inside the 28 px: radius 14 less half the stroke.
    expect(calls).toContainEqual(['arc', 14, 14, 14 - 0.75, 0, Math.PI * 2]);
    expect(calls).toContainEqual(['fill', '#ffffff']);
    expect(calls).toContainEqual(['stroke', '#768a7d', 1.5]);
    // The glyph: centred (14 - 8), scaled from Phosphor's 256 grid to 16, filled in `text`.
    expect(calls).toContainEqual(['translate', 6, 6]);
    expect(calls).toContainEqual(['scale', 16 / 256, 16 / 256]);
    const glyph = calls.find((c) => c[0] === 'fill' && c[1] === '#122117');
    expect(glyph).toBeDefined();
    expect((glyph![2] as { d: string }).d).toBe(PIN_GLYPHS.dog_park.path);
  });

  it('draws again in the other theme’s colours', () => {
    const calls = stubCanvas();
    drawPin('water', { bg: '#0c1410', ring: '#5f7a69', glyph: '#eaf1ec' });
    expect(calls).toContainEqual(['fill', '#0c1410']);
    expect(calls).toContainEqual(['stroke', '#5f7a69', 1.5]);
  });

  it('is null where there is no canvas', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(drawPin('water', tokens)).toBeNull();
  });
});
