import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MotionConfig } from 'motion/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isGroup, TEEMO_ART, TEEMO_POSES, type Group, type Part } from './art';
import { drawTeemo, type TeemoPalette } from './canvas';
import { FIRST_FRAME } from './motionFor';
import { IDLE_LIMIT_S, motionFor, SPRING_TEEMO, Teemo } from './Teemo';

/** The system's reduced-motion setting, which Teemo reads before loading the animated layer. */
function stubReducedMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function parts(g: Group): Part[] {
  return g.children.flatMap((c) => (isGroup(c) ? parts(c) : [c]));
}

describe('Teemo', () => {
  it.each(TEEMO_POSES)('renders the %s pose at the size asked for', (pose) => {
    render(<Teemo pose={pose} size={48} />);
    const svg = screen.getByTestId('teemo');
    expect(svg.getAttribute('data-pose')).toBe(pose);
    expect(svg.getAttribute('width')).toBe('48');
    expect(svg.getAttribute('viewBox')).toBe('0 0 120 120');
    expect(svg.querySelectorAll('[data-layer="art"] path').length).toBeGreaterThan(15);
  });

  it('is decorative by default: hidden from screen readers, no name', () => {
    render(<Teemo pose="rest" />);
    const svg = screen.getByTestId('teemo');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('role')).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('has an accessible name when given a label', () => {
    render(<Teemo pose="celebrate" label="Teemo, celebrating" />);
    const img = screen.getByRole('img', { name: 'Teemo, celebrating' });
    expect(img.getAttribute('aria-hidden')).toBeNull();
  });

  it('animates when motion is allowed, once the animated layer has loaded', async () => {
    render(
      <MotionConfig reducedMotion="never">
        <Teemo pose="idle" />
      </MotionConfig>,
    );
    await waitFor(
      () => expect(screen.getByTestId('teemo').getAttribute('data-animated')).toBe('true'),
      { timeout: 5000 },
    );
  });

  it('swaps in the animated layer without changing the drawing', async () => {
    const drawing = () =>
      [...screen.getByTestId('teemo').querySelectorAll('path')].map((p) => p.getAttribute('d'));
    for (const pose of TEEMO_POSES) {
      const { unmount } = render(
        <MotionConfig reducedMotion="never">
          <Teemo pose={pose} />
        </MotionConfig>,
      );
      const before = drawing();
      await waitFor(
        () => expect(screen.getByTestId('teemo').getAttribute('data-animated')).toBe('true'),
        { timeout: 5000 },
      );
      expect(drawing(), pose).toEqual(before);
      unmount();
    }
  });

  it.each(TEEMO_POSES)('is a still %s pose under reduced motion', async (pose) => {
    stubReducedMotion(true);
    render(<Teemo pose={pose} />);
    const svg = screen.getByTestId('teemo');
    expect(svg.getAttribute('data-animated')).toBe('false');
    await new Promise((r) => setTimeout(r, 120));
    const moved = [...svg.querySelectorAll<SVGElement>('[data-g]')].filter(
      (el) => el.style.transform && el.style.transform !== 'none',
    );
    expect(moved).toEqual([]);
  });

  it('outlines him with the theme token, the sticker colour, or not at all', () => {
    const fills = (outline: 'auto' | 'always' | 'never') => {
      const { container, unmount } = render(<Teemo outline={outline} />);
      const path = container.querySelector<SVGPathElement>('[data-layer="outline"] path');
      const fill = path?.style.fill ?? null;
      unmount();
      return fill;
    };
    expect(fills('auto')).toBe('var(--ol-teemo-outline)');
    expect(fills('always')).toBe('var(--ol-share-outline)');
    expect(fills('never')).toBeNull();
  });

  it('keeps each pose to a few KB of markup', () => {
    for (const pose of TEEMO_POSES) {
      const bytes = renderToStaticMarkup(<Teemo pose={pose} />).length;
      expect(bytes, pose).toBeLessThan(12_000);
    }
  });
});

describe('the drawing', () => {
  it('uses only plain path data, so Path2D on the share card reads it too', () => {
    for (const pose of TEEMO_POSES) {
      const art = TEEMO_ART[pose];
      for (const p of [art.shadow, ...parts(art.root)]) {
        expect(p.d, pose).toMatch(/^M[MmLlHhVvCcQqAaZz0-9.\s-]+$/);
        expect(Boolean(p.fill) !== Boolean(p.stroke), pose).toBe(true);
      }
    }
  });

  it('gives every pose a face and the brand-green collar where his neck shows', () => {
    for (const pose of TEEMO_POSES) {
      const all = parts(TEEMO_ART[pose].root);
      const eyes = all.filter((p) => p.fill === 'eye' || p.stroke === 'pupil');
      expect(eyes.length, pose).toBeGreaterThan(0);
      expect(all.some((p) => p.fill === 'nose')).toBe(true);
    }
    for (const pose of ['idle', 'celebrate', 'oops'] as const) {
      expect(parts(TEEMO_ART[pose].root).some((p) => p.fill === 'collar')).toBe(true);
    }
  });
});

describe('motion', () => {
  it('FIRST_FRAME is the first keyframe of the tracks it names', () => {
    for (const pose of TEEMO_POSES) {
      for (const [group, transform] of Object.entries(FIRST_FRAME[pose] ?? {})) {
        const seg = (motionFor(pose).once ?? []).find(
          (s) => (s as unknown[])[0] === `[data-g="${group}"]`,
        ) as unknown as [string, { rotate: number[] }];
        expect(transform, `${pose} ${group}`).toBe(`rotate(${seg[1].rotate[0]}deg)`);
      }
    }
  });

  const end = (pose: (typeof TEEMO_POSES)[number]) =>
    Math.max(
      ...(motionFor(pose).once ?? []).map((seg) => {
        const opts = (seg as unknown[])[2] as { at?: number; duration?: number };
        return (opts.at ?? 0) + (opts.duration ?? 0);
      }),
    );

  it('idle breathes and blinks, and is still again within 5 s (WCAG 2.2.2)', () => {
    for (let i = 0; i < 20; i++) {
      const m = motionFor('idle');
      expect(m.loops).toBeUndefined();
      expect(end('idle')).toBeLessThanOrEqual(IDLE_LIMIT_S);
      const blinks = (m.once ?? [])
        .filter((seg) => (seg as unknown[])[0] === '[data-g="eyes"]')
        .map((seg) => ((seg as unknown[])[2] as { at: number }).at);
      expect(blinks).toHaveLength(2);
      expect((blinks[1] as number) - (blinks[0] as number)).toBeGreaterThanOrEqual(3);
    }
  });

  it('celebrate is one hop on spring-teemo, within dur-celebrate', () => {
    const once = motionFor('celebrate').once ?? [];
    const springs = once.filter(
      (seg) => ((seg as unknown[])[2] as { type?: string }).type === 'spring',
    );
    expect(springs.length).toBeGreaterThan(0);
    for (const seg of springs) expect((seg as unknown[])[2]).toMatchObject(SPRING_TEEMO);
    expect(SPRING_TEEMO).toMatchObject({ stiffness: 400, damping: 22 });
    expect(end('celebrate')).toBeLessThanOrEqual(1.5);
    expect(motionFor('celebrate').loops).toBeUndefined();
  });

  it('only sniff loops (it is the loading indicator); the rest end', () => {
    expect(motionFor('sniff').loops?.length).toBeGreaterThan(0);
    for (const pose of ['idle', 'celebrate', 'rest', 'oops'] as const) {
      expect(motionFor(pose).loops, pose).toBeUndefined();
      expect(end(pose), pose).toBeLessThanOrEqual(IDLE_LIMIT_S);
    }
  });
});

describe('drawTeemo (canvas)', () => {
  class FakePath {
    constructor(public d: string) {}
  }
  const palette = new Proxy({} as TeemoPalette, { get: (_, k) => `colour-${String(k)}` });

  function recorder() {
    const calls: Array<{ name: string; style?: string }> = [];
    const state: Record<string, unknown> = {};
    const ctx = new Proxy(state, {
      get(target, name: string) {
        if (name in target) return target[name];
        return () => {
          calls.push({
            name,
            style: String(name === 'stroke' ? target.strokeStyle : target.fillStyle),
          });
        };
      },
      set(target, name: string, value) {
        target[name] = value;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    return { ctx, calls };
  }

  it('draws the outline first when asked, then the coat, as paths', () => {
    vi.stubGlobal('Path2D', FakePath);
    const { ctx, calls } = recorder();
    drawTeemo(ctx, 'celebrate', { x: 0, y: 0, size: 200 }, palette, { outline: 6 });
    const firstCoat = calls.findIndex((c) => c.style === 'colour-fur');
    const outline = calls.filter((c) => c.style === 'colour-outline');
    expect(outline.length).toBeGreaterThan(10);
    expect(calls.findIndex((c) => c.style === 'colour-outline')).toBeLessThan(firstCoat);
    expect(calls.some((c) => c.style === 'colour-tongue')).toBe(true);
  });

  it('draws no outline by default', () => {
    vi.stubGlobal('Path2D', FakePath);
    const { ctx, calls } = recorder();
    drawTeemo(ctx, 'idle', { x: 0, y: 0, size: 120 }, palette);
    expect(calls.some((c) => c.style === 'colour-outline')).toBe(false);
    expect(calls.some((c) => c.style === 'colour-collar')).toBe(true);
  });
});
