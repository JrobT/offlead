import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { springAt, springLinear, springShape } from './springCurve';
import { dur, springs, staggerMs, STAGGER_CARDS, STAGGER_ROWS, type SpringName } from './tokens';

// DESIGN.md §5's motion tokens live twice: as --ol-* variables in styles/tokens.css (CSS-only
// motion) and in tokens.ts (code). These tests keep them the same, and the springs inside the
// rules: none longer than dur-screen, small overshoots only.

const css = readFileSync(path.resolve(import.meta.dirname, '../../styles/tokens.css'), 'utf8');

/** A custom property's value from tokens.css, whitespace collapsed. */
function token(name: string): string {
  const match = new RegExp(`--ol-${name}:([^;]+);`).exec(css);
  if (!match?.[1]) throw new Error(`--ol-${name} is not in tokens.css`);
  return match[1].replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim();
}

describe('motion tokens', () => {
  it('match the durations in tokens.ts', () => {
    expect(token('dur-instant')).toBe(`${dur.instant}ms`);
    expect(token('dur-quick')).toBe(`${dur.quick}ms`);
    expect(token('dur-base')).toBe(`${dur.base}ms`);
    expect(token('dur-screen')).toBe(`${dur.screen}ms`);
    expect(token('dur-reduced')).toBe(`${dur.reduced}ms`);
    expect(token('stagger')).toBe('40ms');
    expect(token('rise')).toBe('8px');
  });

  for (const name of Object.keys(springs) as SpringName[]) {
    it(`--ol-spring-${name} is the curve of springs.${name}`, () => {
      const s = springs[name];
      const want = `${s.ms}ms ${springLinear(s, s.ms)}`;
      // On drift the message is the new token to paste into tokens.css.
      expect(token(`spring-${name}`), `--ol-spring-${name}: ${want};`).toBe(want);
    });

    it(`spring-${name} settles inside its CSS length, within dur-screen`, () => {
      const s = springs[name];
      const shape = springShape(s);
      expect(shape.settle).toBeLessThanOrEqual(s.ms);
      expect(s.ms).toBeLessThanOrEqual(dur.screen);
      // "More": alive, but a small overshoot (DESIGN.md §5 quotes these).
      expect(shape.overshoot).toBeGreaterThan(0.01);
      expect(shape.overshoot).toBeLessThan(0.1);
    });
  }

  it('quotes the overshoots DESIGN.md §5 gives', () => {
    const pct = (name: SpringName) => Math.round(springShape(springs[name]).overshoot * 100);
    expect(pct('press')).toBe(6);
    expect(pct('pop')).toBe(9);
    expect(pct('glide')).toBe(2);
    expect(pct('enter')).toBe(3);
  });
});

describe('springCurve', () => {
  it('starts at rest at 0 and ends at 1', () => {
    for (const s of Object.values(springs)) {
      expect(springAt(s, 0)).toBeCloseTo(0, 6);
      expect(springAt(s, 2)).toBeCloseTo(1, 4);
    }
    // Critically and over-damped springs too.
    expect(springAt({ stiffness: 100, damping: 20 }, 0)).toBeCloseTo(0, 6);
    expect(springAt({ stiffness: 100, damping: 40 }, 3)).toBeCloseTo(1, 3);
  });

  it('writes a linear() curve from 0 to exactly 1', () => {
    const curve = springLinear(springs.press, 250, 10);
    expect(curve.startsWith('linear(0, ')).toBe(true);
    expect(curve.endsWith(', 1)')).toBe(true);
    expect(curve.split(',')).toHaveLength(11);
  });
});

describe('staggerMs', () => {
  it('is 40 ms apart, up to the count, then holds', () => {
    expect([0, 1, 2, 3, 4].map((i) => staggerMs(i, STAGGER_CARDS))).toEqual([0, 40, 80, 80, 80]);
    expect([0, 5, 6, 20].map((i) => staggerMs(i, STAGGER_ROWS))).toEqual([0, 200, 200, 200]);
    expect(staggerMs(-1)).toBe(0);
    expect(staggerMs(Number.NaN)).toBe(0);
    expect(staggerMs(3, 1)).toBe(0);
  });
});
