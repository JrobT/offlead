import { afterEach, describe, expect, it, vi } from 'vitest';
import { pop, springTiming } from './pop';
import { springs } from './tokens';

afterEach(() => {
  document.documentElement.style.removeProperty('--ol-spring-pop');
  vi.unstubAllGlobals();
});

describe('springTiming', () => {
  it('reads the spring from its CSS variable', () => {
    document.documentElement.style.setProperty('--ol-spring-pop', '300ms linear(0, 1.09, 1)');
    expect(springTiming('pop')).toEqual({ duration: 300, easing: 'linear(0, 1.09, 1)' });
  });

  it('falls back to the token length on ease-out without the variable', () => {
    expect(springTiming('pop')).toEqual({
      duration: springs.pop.ms,
      easing: 'cubic-bezier(0.2, 0, 0, 1)',
    });
  });
});

describe('pop', () => {
  it('scales from 0.94 to rest as a Web Animation', () => {
    const el = document.createElement('div');
    const animate = vi.fn(() => ({}) as Animation);
    el.animate = animate as unknown as typeof el.animate;
    pop(el);
    expect(animate).toHaveBeenCalledWith(
      { scale: ['0.94', '1'] },
      expect.objectContaining({ duration: 300 }),
    );
  });

  it('does nothing under reduced motion', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce') }));
    const el = document.createElement('div');
    const animate = vi.fn();
    el.animate = animate as unknown as typeof el.animate;
    expect(pop(el)).toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });

  it('gives up quietly where the easing is not supported', () => {
    const el = document.createElement('div');
    el.animate = (() => {
      throw new TypeError('bad easing');
    }) as unknown as typeof el.animate;
    expect(pop(el)).toBeNull();
  });
});
