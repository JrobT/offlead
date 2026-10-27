import type { Line } from '@offlead/core';
import { describe, expect, it, vi } from 'vitest';
import { easeInOut, routeDrawDuration } from './motion';
import {
  LAYER_IDS,
  PLANNED_OPACITY_WHILE_WALKING,
  progressGradient,
  RouteController,
} from './routeLayer';
import { createClock, createFakeMap } from './test-map';

// Colour names stand in for the real tokens: the controller only passes them on.
const tokens = { route: 'route-colour', routeCasing: 'casing-colour', primary: 'primary-colour' };

// A 3 km loop (0.75 km a side) that returns to its start.
const loop: Line = [
  [-0.15, 51.46],
  [-0.15, 51.4667],
  [-0.1392, 51.4667],
  [-0.1392, 51.46],
  [-0.15, 51.46],
];
// A one-way line whose ends are far apart.
const oneWay: Line = [
  [-0.15, 51.46],
  [-0.13, 51.46],
];

function setup(reducedMotion = false) {
  const fake = createFakeMap();
  const clock = createClock();
  const onState = vi.fn();
  let reduced = reducedMotion;
  const controller = new RouteController(fake.map, {
    tokens: () => tokens,
    reducedMotion: () => reduced,
    now: clock.now,
    raf: clock.raf,
    cancelRaf: clock.cancelRaf,
    onState,
  });
  controller.install();
  return {
    ...fake,
    clock,
    controller,
    onState,
    setReduced: (v: boolean) => (reduced = v),
  };
}

/** The share of the line a gradient shows: 1 for all, 0 for none, else the step. */
function shown(gradient: unknown): number {
  const g = gradient as unknown[];
  if (g[0] === 'step') return g[3] as number;
  return g[4] === 'transparent' ? 0 : 1;
}

describe('progressGradient', () => {
  it('shows nothing at 0, everything at 1 and a hard edge between', () => {
    expect(shown(progressGradient('c', 0))).toBe(0);
    expect(shown(progressGradient('c', 1))).toBe(1);
    expect(shown(progressGradient('c', 1.5))).toBe(1);
    expect(shown(progressGradient('c', -1))).toBe(0);
    expect(progressGradient('c', 0.4)).toEqual([
      'step',
      ['line-progress'],
      'c',
      0.4,
      'transparent',
    ]);
  });
});

describe('RouteController.install', () => {
  it('adds a 5 px route line on a 9 px casing, with round caps and joins', () => {
    const { layer, sources } = setup();
    expect(layer(LAYER_IDS.routeCasing).paint['line-width']).toBe(9);
    expect(layer(LAYER_IDS.routeLine).paint['line-width']).toBe(5);
    for (const id of [LAYER_IDS.routeCasing, LAYER_IDS.routeLine, LAYER_IDS.routeWalked]) {
      expect(layer(id).layout).toEqual({ 'line-cap': 'round', 'line-join': 'round' });
    }
    // line-gradient needs lineMetrics.
    expect(sources.get(LAYER_IDS.routeSource)?.spec.lineMetrics).toBe(true);
  });

  it('draws the casing under the route, the walked part over it, and the markers on top', () => {
    const { layers } = setup();
    expect(layers.map((l) => l.id)).toEqual([
      LAYER_IDS.trackLine,
      LAYER_IDS.routeCasing,
      LAYER_IDS.routeLine,
      LAYER_IDS.routeWalked,
      LAYER_IDS.endCasing,
      LAYER_IDS.endDot,
    ]);
  });

  it('adds a 12 px primary dot with a 2.5 px casing, and a 4 px primary track', () => {
    const { layer } = setup();
    expect(layer(LAYER_IDS.endDot).paint).toMatchObject({
      'circle-radius': 6,
      'circle-color': 'primary-colour',
    });
    expect(layer(LAYER_IDS.endCasing).paint).toMatchObject({
      'circle-radius': 8.5,
      'circle-color': 'casing-colour',
    });
    expect(layer(LAYER_IDS.trackLine).paint).toMatchObject({
      'line-width': 4,
      'line-color': 'primary-colour',
    });
  });

  it('colours the layers from the tokens', () => {
    const { layer, controller } = setup();
    controller.setRoute(loop, { animate: false });
    expect(layer(LAYER_IDS.routeLine).paint['line-gradient']).toEqual(
      progressGradient('route-colour', 1),
    );
    expect(layer(LAYER_IDS.routeCasing).paint['line-gradient']).toEqual(
      progressGradient('casing-colour', 1),
    );
  });
});

describe('the draw animation', () => {
  it('draws from nothing to everything over 1.2 to 2.0 s, eased', () => {
    const { layer, controller, clock, onState } = setup();
    controller.setRoute(loop); // about 3 km
    expect(onState).toHaveBeenLastCalledWith('drawing');
    expect(shown(layer(LAYER_IDS.routeLine).paint['line-gradient'])).toBe(0);

    const progressAt = (ms: number) => {
      clock.tick(ms);
      return shown(layer(LAYER_IDS.routeLine).paint['line-gradient']);
    };
    // About 3 km → about 1.6 s.
    expect(controller.routeLengthMeters).toBeGreaterThan(2900);
    expect(controller.routeLengthMeters).toBeLessThan(3100);
    const duration = routeDrawDuration(controller.routeLengthMeters);
    expect(duration).toBeGreaterThan(1550);
    expect(duration).toBeLessThan(1650);
    expect(progressAt(duration / 2)).toBeCloseTo(easeInOut(0.5), 3);
    expect(progressAt(duration / 4)).toBeCloseTo(easeInOut(0.75), 3);
    expect(onState).not.toHaveBeenCalledWith('drawn');
    expect(progressAt(duration)).toBe(1);
    expect(onState).toHaveBeenLastCalledWith('drawn');
    expect(clock.pending).toBe(0);
  });

  it('keeps the casing in step with the line', () => {
    const { layer, controller, clock } = setup();
    controller.setRoute(loop);
    clock.tick(600);
    expect(shown(layer(LAYER_IDS.routeCasing).paint['line-gradient'])).toBe(
      shown(layer(LAYER_IDS.routeLine).paint['line-gradient']),
    );
  });

  it('is instant with reduced motion: no frames, drawn at once', () => {
    const { layer, controller, clock, onState } = setup(true);
    controller.setRoute(loop);
    expect(clock.pending).toBe(0);
    expect(shown(layer(LAYER_IDS.routeLine).paint['line-gradient'])).toBe(1);
    expect(onState).toHaveBeenCalledWith('drawn');
    expect(onState).not.toHaveBeenCalledWith('drawing');
  });

  it('is instant when asked not to animate', () => {
    const { layer, controller, clock } = setup();
    controller.setRoute(loop, { animate: false });
    expect(clock.pending).toBe(0);
    expect(shown(layer(LAYER_IDS.routeLine).paint['line-gradient'])).toBe(1);
  });

  it('replays from the start', () => {
    const { layer, controller, clock } = setup();
    controller.setRoute(loop, { animate: false });
    controller.replay();
    expect(shown(layer(LAYER_IDS.routeLine).paint['line-gradient'])).toBe(0);
    clock.tick(5000);
    expect(shown(layer(LAYER_IDS.routeLine).paint['line-gradient'])).toBe(1);
  });

  it('replays instantly with reduced motion', () => {
    const { layer, controller, clock, setReduced } = setup();
    controller.setRoute(loop, { animate: false });
    setReduced(true);
    controller.replay();
    expect(clock.pending).toBe(0);
    expect(shown(layer(LAYER_IDS.routeLine).paint['line-gradient'])).toBe(1);
  });

  it('a new route cancels the draw in progress', () => {
    const { controller, clock } = setup();
    controller.setRoute(loop);
    clock.tick(300);
    controller.setRoute(oneWay);
    expect(clock.pending).toBe(1); // one frame queued, not two
  });

  it('waits for the layers when the style is still loading', () => {
    const fake = createFakeMap();
    const clock = createClock();
    const controller = new RouteController(fake.map, {
      tokens: () => tokens,
      reducedMotion: () => false,
      now: clock.now,
      raf: clock.raf,
      cancelRaf: clock.cancelRaf,
    });
    controller.setRoute(loop); // before style.load
    expect(clock.pending).toBe(0);
    fake.emit('style.load'); // installs the layers, then starts the draw
    expect(fake.layers.length).toBeGreaterThan(0);
    expect(clock.pending).toBe(1);
  });
});

describe('route data and markers', () => {
  it('puts the route and its markers into the sources', () => {
    const { sources, controller } = setup();
    controller.setRoute(oneWay, { animate: false });
    const route = sources.get(LAYER_IDS.routeSource)?.data as { geometry: { coordinates: Line } };
    expect(route.geometry.coordinates).toEqual(oneWay);
    const ends = sources.get(LAYER_IDS.endsSource)?.data as {
      features: { properties: { role: string } }[];
    };
    expect(ends.features.map((f) => f.properties.role)).toEqual(['start', 'end']);
  });

  it('shows one marker for a loop, which ends where it began', () => {
    const { sources, controller } = setup();
    controller.setRoute(loop, { animate: false });
    const ends = sources.get(LAYER_IDS.endsSource)?.data as { features: unknown[] };
    expect(ends.features).toHaveLength(1);
  });

  it('clears everything for null and for a one-point line', () => {
    const { sources, controller, onState } = setup();
    controller.setRoute(loop, { animate: false });
    controller.setRoute(null);
    expect((sources.get(LAYER_IDS.routeSource)?.data as { features: unknown[] }).features).toEqual(
      [],
    );
    expect((sources.get(LAYER_IDS.endsSource)?.data as { features: unknown[] }).features).toEqual(
      [],
    );
    expect(onState).toHaveBeenLastCalledWith('idle');
    controller.setRoute([[0, 0]]);
    expect(controller.routeLengthMeters).toBe(0);
  });

  it('draws a recorded track', () => {
    const { sources, controller } = setup();
    controller.setTrack(oneWay);
    expect(
      (sources.get(LAYER_IDS.trackSource)?.data as { geometry: unknown }).geometry,
    ).toBeTruthy();
    controller.setTrack(null);
    expect((sources.get(LAYER_IDS.trackSource)?.data as { features: unknown[] }).features).toEqual(
      [],
    );
  });
});

describe('the walked part', () => {
  it('draws the walked part in full route colour and dims the planned loop to 70%', () => {
    const { layer, controller } = setup();
    controller.setRoute(loop, { animate: false });
    expect(layer(LAYER_IDS.routeLine).paint['line-opacity']).toBe(1);
    expect(shown(layer(LAYER_IDS.routeWalked).paint['line-gradient'])).toBe(0);

    controller.setWalked(0.4);
    expect(layer(LAYER_IDS.routeLine).paint['line-opacity']).toBe(PLANNED_OPACITY_WHILE_WALKING);
    expect(PLANNED_OPACITY_WHILE_WALKING).toBe(0.7);
    expect(shown(layer(LAYER_IDS.routeWalked).paint['line-gradient'])).toBe(0.4);
    expect(layer(LAYER_IDS.routeWalked).paint['line-gradient']).toEqual(
      progressGradient('route-colour', 0.4),
    );

    controller.setWalked(null);
    expect(layer(LAYER_IDS.routeLine).paint['line-opacity']).toBe(1);
    expect(shown(layer(LAYER_IDS.routeWalked).paint['line-gradient'])).toBe(0);
  });

  it('clamps the fraction to 0–1', () => {
    const { layer, controller } = setup();
    controller.setRoute(loop, { animate: false });
    controller.setWalked(3);
    expect(shown(layer(LAYER_IDS.routeWalked).paint['line-gradient'])).toBe(1);
    controller.setWalked(-1);
    expect(shown(layer(LAYER_IDS.routeWalked).paint['line-gradient'])).toBe(0);
  });

  it('never shows more walked than drawn', () => {
    const { layer, controller, clock } = setup();
    controller.setRoute(loop);
    controller.setWalked(0.9);
    clock.tick(100);
    const drawn = shown(layer(LAYER_IDS.routeLine).paint['line-gradient']);
    expect(shown(layer(LAYER_IDS.routeWalked).paint['line-gradient'])).toBeLessThanOrEqual(drawn);
  });
});

describe('style swaps (theme change, basemap fallback)', () => {
  it('re-adds the layers and keeps the state', () => {
    const { layers, layer, controller, reloadStyle } = setup();
    controller.setRoute(loop, { animate: false });
    controller.setWalked(0.5);
    controller.setTrack(oneWay);
    reloadStyle();
    expect(layers.map((l) => l.id)).toContain(LAYER_IDS.routeLine);
    expect(shown(layer(LAYER_IDS.routeLine).paint['line-gradient'])).toBe(1);
    expect(shown(layer(LAYER_IDS.routeWalked).paint['line-gradient'])).toBe(0.5);
    expect(layer(LAYER_IDS.routeLine).paint['line-opacity']).toBe(0.7);
  });

  it('re-reads the tokens when asked (a theme change)', () => {
    const fake = createFakeMap();
    let current = tokens;
    const controller = new RouteController(fake.map, {
      tokens: () => current,
      reducedMotion: () => true,
    });
    controller.install();
    controller.setRoute(loop);
    current = { route: 'dark-route', routeCasing: 'dark-casing', primary: 'dark-primary' };
    controller.refreshColours();
    expect(fake.layer(LAYER_IDS.routeLine).paint['line-gradient']).toEqual(
      progressGradient('dark-route', 1),
    );
    expect(fake.layer(LAYER_IDS.endDot).paint['circle-color']).toBe('dark-primary');
  });

  it('stops listening after dispose', () => {
    const { controller, spies } = setup();
    controller.dispose();
    expect(spies.off).toHaveBeenCalledWith('style.load', expect.any(Function));
  });
});
