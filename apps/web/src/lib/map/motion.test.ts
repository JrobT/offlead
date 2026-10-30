import { describe, expect, it } from 'vitest';
import {
  cubicBezier,
  easeInOut,
  easingFrom,
  FLY_DURATION_MS,
  prefersReducedMotion,
  resolveReducedMotion,
  routeDrawDuration,
} from './motion';

describe('routeDrawDuration', () => {
  it('is 1.6 s for 3 km, per DESIGN.md', () => {
    expect(routeDrawDuration(3000)).toBe(1600);
  });

  it('scales between 1.2 s and 2.0 s by length', () => {
    expect(routeDrawDuration(0)).toBe(1200);
    expect(routeDrawDuration(1000)).toBe(1200);
    expect(routeDrawDuration(5000)).toBe(2000);
    expect(routeDrawDuration(40_000)).toBe(2000);
    expect(routeDrawDuration(2000)).toBeGreaterThan(1200);
    expect(routeDrawDuration(2000)).toBeLessThan(1600);
  });

  it('survives a nonsense length', () => {
    expect(routeDrawDuration(Number.NaN)).toBe(1200);
  });
});

describe('easeInOut (cubic-bezier(0.45, 0, 0.2, 1))', () => {
  it('starts at 0 and ends at 1', () => {
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(1)).toBe(1);
    expect(easeInOut(-1)).toBe(0);
    expect(easeInOut(2)).toBe(1);
  });

  it('is monotonic', () => {
    let last = 0;
    for (let i = 1; i <= 100; i++) {
      const y = easeInOut(i / 100);
      expect(y).toBeGreaterThanOrEqual(last);
      last = y;
    }
  });

  it('eases in slowly and out slowly', () => {
    expect(easeInOut(0.1)).toBeLessThan(0.1); // slow start
    expect(easeInOut(0.9)).toBeGreaterThan(0.9); // slow finish
  });

  it('matches known CSS values', () => {
    // cubic-bezier(0.25, 0.1, 0.25, 1) is CSS `ease`: ease(0.5) is about 0.8024.
    expect(cubicBezier(0.25, 0.1, 0.25, 1)(0.5)).toBeCloseTo(0.8024, 3);
    // A linear curve is the identity.
    expect(cubicBezier(0, 0, 1, 1)(0.3)).toBeCloseTo(0.3, 4);
  });
});

describe('constants and reduced motion', () => {
  it('flies for 600 ms', () => {
    expect(FLY_DURATION_MS).toBe(600);
  });

  it('reads the media query', () => {
    expect(prefersReducedMotion({ matchMedia: () => ({ matches: true }) as MediaQueryList })).toBe(
      true,
    );
    expect(prefersReducedMotion({ matchMedia: () => ({ matches: false }) as MediaQueryList })).toBe(
      false,
    );
  });
});

describe('resolveReducedMotion', () => {
  it('lets an explicit override win', () => {
    expect(resolveReducedMotion(true, false, false)).toBe(true);
    expect(resolveReducedMotion(false, true, true)).toBe(false);
  });

  it('then the app’s MotionConfig ("always" / "never" / "user" all resolve to a boolean)', () => {
    expect(resolveReducedMotion(undefined, true, false)).toBe(true);
    expect(resolveReducedMotion(undefined, false, true)).toBe(false);
  });

  it('then the system setting', () => {
    expect(resolveReducedMotion(undefined, null, true)).toBe(true);
    expect(resolveReducedMotion(undefined, null, false)).toBe(false);
  });
});

describe('easingFrom', () => {
  it('plays a linear() curve with evenly spaced values, overshoot and all', () => {
    const f = easingFrom('linear(0, 0.5, 1.1, 1)');
    expect(f(0)).toBe(0);
    expect(f(1 / 3)).toBeCloseTo(0.5);
    expect(f(1 / 2)).toBeCloseTo(0.8);
    expect(f(2 / 3)).toBeCloseTo(1.1);
    expect(f(1)).toBe(1);
  });

  it('honours % stops and spreads the stops between them evenly', () => {
    const f = easingFrom('linear(0, 0.2 10%, 0.6, 1)');
    expect(f(0.1)).toBeCloseTo(0.2);
    expect(f(0.55)).toBeCloseTo(0.6);
    expect(f(0.775)).toBeCloseTo(0.8);
  });

  it('plays the real spring-pop token from tokens.css', async () => {
    const { readFileSync } = await import('node:fs');
    const path = await import('node:path');
    const css = readFileSync(path.resolve(import.meta.dirname, '../../styles/tokens.css'), 'utf8');
    const token = /--ol-spring-pop:\s*(\d+)ms\s*(linear\([^)]*\))/.exec(css);
    expect(token).not.toBeNull();
    const f = easingFrom(token![2]!.replace(/\s+/g, ' '));
    const peak = Math.max(...Array.from({ length: 101 }, (_, i) => f(i / 100)));
    // DESIGN.md §5: ~9% overshoot, and it ends at rest.
    expect(peak).toBeGreaterThan(1.05);
    expect(peak).toBeLessThan(1.12);
    expect(f(1)).toBe(1);
  });

  it('reads cubic-bezier(), and eases out for anything else', () => {
    expect(easingFrom('cubic-bezier(0.45, 0, 0.2, 1)')(0.5)).toBeCloseTo(easeInOut(0.5));
    expect(easingFrom('ease')(0.5)).toBeCloseTo(cubicBezier(0.2, 0, 0, 1)(0.5));
    expect(easingFrom('linear(nope)')(0.5)).toBeCloseTo(cubicBezier(0.2, 0, 0, 1)(0.5));
  });
});
