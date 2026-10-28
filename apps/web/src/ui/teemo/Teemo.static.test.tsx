// The static first render (the Walk screen's first-load budget, docs/perf.md): Teemo is a
// plain SVG at once, and the animated layer (Motion) is a separate chunk. This file is
// separate so that no other test has already loaded that chunk into the module registry.
import { cleanup, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEEMO_POSES } from './art';
import { Teemo } from './Teemo';

const loads = vi.hoisted(() => ({ animated: 0 }));
vi.mock('./TeemoAnimated', async (importOriginal) => {
  loads.animated += 1;
  return importOriginal();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Teemo, first render', () => {
  it.each(TEEMO_POSES)('draws the %s pose at once, before any animation has loaded', (pose) => {
    render(<Teemo pose={pose} />);
    const svg = screen.getByTestId('teemo');
    expect(svg.querySelectorAll('[data-layer="art"] path').length).toBeGreaterThan(15);
    expect(svg.getAttribute('data-animated')).toBe('false');
    expect(loads.animated).toBe(0);
    // Server-side markup is the same static pose.
    expect(renderToStaticMarkup(<Teemo pose={pose} />)).toContain(`data-pose="${pose}"`);
  });

  it('draws the head tilt where the oops animation starts, so the swap does not jump', () => {
    const { container } = render(<Teemo pose="oops" />);
    const head = container.querySelector<SVGElement>('[data-g="head"]');
    expect(head?.style.transform).toBe('rotate(8deg)');
    expect(head?.style.transformBox).toBe('view-box');
    expect(container.querySelector<SVGElement>('[data-g="ear"]')?.style.transform).toBe(
      'rotate(-10deg)',
    );
    // The poses that start from their drawing carry no transform at all.
    cleanup();
    const idle = render(<Teemo pose="idle" />).container;
    expect(
      [...idle.querySelectorAll<SVGElement>('[data-g]')].filter((g) => g.style.transform),
    ).toEqual([]);
  });

  it('never loads the animated layer under reduced motion, and draws the plain pose', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    render(<Teemo pose="oops" />);
    await wait(400);
    expect(loads.animated).toBe(0);
    const svg = screen.getByTestId('teemo');
    expect(svg.getAttribute('data-animated')).toBe('false');
    // Reduced motion shows the resting pose, with no start-of-animation tilt.
    expect(svg.querySelector<SVGElement>('[data-g="head"]')?.style.transform).toBe('');
  });

  it('loads the animated layer when idle, and only then', async () => {
    render(<Teemo pose="idle" />);
    expect(loads.animated).toBe(0);
    await vi.waitFor(() => expect(loads.animated).toBe(1), { timeout: 5000 });
    await vi.waitFor(
      () => expect(screen.getByTestId('teemo').getAttribute('data-animated')).toBe('true'),
      { timeout: 5000 },
    );
  });
});
