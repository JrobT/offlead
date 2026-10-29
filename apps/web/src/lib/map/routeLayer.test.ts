import type { Line } from '@offlead/core';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { easeInOut, routeDrawDuration } from './motion';
import {
  CONNECTOR_DASH,
  CONNECTOR_LINE_WIDTH,
  CONNECTOR_OPACITY,
  GRADIENT_EDGE,
  LAYER_IDS,
  progressGradient,
  REMAINING_LINE_WIDTH,
  REMAINING_OPACITY,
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
  const readTokens = vi.fn(() => tokens);
  let reduced = reducedMotion;
  const controller = new RouteController(fake.map, {
    tokens: readTokens,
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
    readTokens,
    setReduced: (v: boolean) => (reduced = v),
  };
}

/**
 * The share of the line a gradient shows: 1 for all, 0 for none, else where the colour
 * ends. Every gradient must be an `interpolate` (never a `step`) to keep MapLibre's
 * colour ramp at 256 px.
 */
function shown(gradient: unknown): number {
  const g = gradient as unknown[];
  expect(g[0]).toBe('interpolate');
  expect(g[2]).toEqual(['line-progress']);
  const stops = g.slice(3);
  if (stops.length === 4) return stops[1] === 'transparent' ? 0 : 1;
  return stops[2] as number;
}

describe('progressGradient', () => {
  it('shows nothing at 0, everything at 1 and the colour up to the progress between', () => {
    expect(shown(progressGradient('c', 0))).toBe(0);
    expect(shown(progressGradient('c', 1))).toBe(1);
    expect(shown(progressGradient('c', 1.5))).toBe(1);
    expect(shown(progressGradient('c', -1))).toBe(0);
    expect(progressGradient('c', 0.4)).toEqual([
      'interpolate',
      ['linear'],
      ['line-progress'],
      0,
      'c',
      0.4,
      'c',
      0.4 + GRADIENT_EDGE,
      'transparent',
      1,
      'transparent',
    ]);
  });

  it('keeps the stops strictly ascending, which MapLibre requires', () => {
    for (const p of [1e-9, 0.0001, 0.3, 0.5, 0.9, 0.9998, 0.9999]) {
      const stops = (progressGradient('c', p) as unknown[]).slice(3).filter((_, i) => i % 2 === 0);
      for (let i = 1; i < stops.length; i++)
        expect(stops[i] as number).toBeGreaterThan(stops[i - 1] as number);
    }
    expect(GRADIENT_EDGE).toBe(1e-4);
  });

  it('is never a step expression', () => {
    for (const p of [0, 0.2, 0.7, 1])
      expect(JSON.stringify(progressGradient('c', p))).not.toContain('"step"');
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

  it('draws the casing under the route, the walked part over it, then the markers and the position dot', () => {
    const { layers } = setup();
    expect(layers.map((l) => l.id)).toEqual([
      LAYER_IDS.trackLine,
      LAYER_IDS.connectorLine,
      LAYER_IDS.routeCasing,
      LAYER_IDS.routeLine,
      LAYER_IDS.routeWalked,
      LAYER_IDS.endCasing,
      LAYER_IDS.endDot,
      LAYER_IDS.positionCasing,
      LAYER_IDS.positionDot,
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

describe('while walking', () => {
  it('draws the walked part in full 5 px route colour over a 3 px, 65% remaining loop', () => {
    const { layer, controller } = setup();
    controller.setRoute(loop, { animate: false });
    expect(layer(LAYER_IDS.routeLine).paint['line-opacity']).toBe(1);
    expect(layer(LAYER_IDS.routeLine).paint['line-width']).toBe(5);
    expect(shown(layer(LAYER_IDS.routeWalked).paint['line-gradient'])).toBe(0);

    controller.setWalked(0.4);
    expect(REMAINING_OPACITY).toBe(0.65);
    expect(REMAINING_LINE_WIDTH).toBe(3);
    expect(layer(LAYER_IDS.routeLine).paint['line-opacity']).toBe(0.65);
    expect(layer(LAYER_IDS.routeLine).paint['line-width']).toBe(3);
    // The casing stays 9 px and full, under both.
    expect(layer(LAYER_IDS.routeCasing).paint['line-width']).toBe(9);
    expect(layer(LAYER_IDS.routeCasing).paint['line-opacity']).toBeUndefined();
    // The walked layer is 5 px, full route colour.
    expect(layer(LAYER_IDS.routeWalked).paint['line-width']).toBe(5);
    expect(layer(LAYER_IDS.routeWalked).paint['line-opacity']).toBeUndefined();
    expect(shown(layer(LAYER_IDS.routeWalked).paint['line-gradient'])).toBe(0.4);
    expect(layer(LAYER_IDS.routeWalked).paint['line-gradient']).toEqual(
      progressGradient('route-colour', 0.4),
    );

    controller.setWalked(null);
    expect(layer(LAYER_IDS.routeLine).paint['line-opacity']).toBe(1);
    expect(layer(LAYER_IDS.routeLine).paint['line-width']).toBe(5);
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

  it('puts a 12 px route dot with a 2.5 px route-casing ring on the walker', () => {
    const { layer, sources, controller } = setup();
    expect(layer(LAYER_IDS.positionDot).paint).toMatchObject({
      'circle-radius': 6,
      'circle-color': 'route-colour',
    });
    expect(layer(LAYER_IDS.positionCasing).paint).toMatchObject({
      'circle-radius': 8.5,
      'circle-color': 'casing-colour',
    });
    expect(
      (sources.get(LAYER_IDS.positionSource)?.data as { features: unknown[] }).features,
    ).toEqual([]);

    controller.setPosition([-0.14, 51.465]);
    expect(sources.get(LAYER_IDS.positionSource)?.data).toMatchObject({
      geometry: { type: 'Point', coordinates: [-0.14, 51.465] },
    });
    controller.setPosition(null);
    expect(
      (sources.get(LAYER_IDS.positionSource)?.data as { features: unknown[] }).features,
    ).toEqual([]);
  });

  it('keeps the dot after a style swap, in the new theme colours', () => {
    const { layer, sources, controller, reloadStyle } = setup();
    controller.setPosition([-0.14, 51.465]);
    reloadStyle();
    expect(sources.get(LAYER_IDS.positionSource)?.data).toMatchObject({
      geometry: { type: 'Point' },
    });
    expect(layer(LAYER_IDS.positionDot).paint['circle-color']).toBe('route-colour');
  });
});

describe('the walker-to-loop connector (decision 67)', () => {
  const connector: Line = [
    [-0.153, 51.457],
    [-0.15, 51.46],
  ];

  it('is a faint dashed route line under the loop, with no casing', () => {
    const { layer, layers } = setup();
    const line = layer(LAYER_IDS.connectorLine);
    expect(line.paint).toMatchObject({
      'line-color': 'route-colour',
      'line-width': CONNECTOR_LINE_WIDTH,
      'line-opacity': CONNECTOR_OPACITY,
      'line-dasharray': CONNECTOR_DASH,
    });
    expect(CONNECTOR_LINE_WIDTH).toBeLessThan(5);
    expect(CONNECTOR_OPACITY).toBeLessThan(1);
    const ids = layers.map((l) => l.id);
    expect(ids.indexOf(LAYER_IDS.connectorLine)).toBeLessThan(ids.indexOf(LAYER_IDS.routeCasing));
  });

  it('is drawn when set, cleared with null, and kept through a style swap', () => {
    const { sources, controller, reloadStyle, layer } = setup();
    const data = () =>
      sources.get(LAYER_IDS.connectorSource)?.data as { type: string; geometry?: unknown };
    expect(data()).toMatchObject({ features: [] });
    controller.setConnector(connector);
    expect(data()).toMatchObject({ geometry: { type: 'LineString', coordinates: connector } });
    reloadStyle();
    expect(data()).toMatchObject({ geometry: { type: 'LineString' } });
    expect(layer(LAYER_IDS.connectorLine).paint['line-color']).toBe('route-colour');
    controller.setConnector(null);
    expect(data()).toMatchObject({ features: [] });
  });

  it('is framed with the route', () => {
    const { controller } = setup();
    controller.setRoute(loop, { animate: false });
    const loopOnly = controller.bounds!;
    controller.setConnector(connector);
    const both = controller.bounds!;
    expect(both[0][0]).toBeCloseTo(-0.153);
    expect(both[0][1]).toBeCloseTo(51.457);
    expect(both[1]).toEqual(loopOnly[1]);
    // No route, no bounds: the connector alone is never framed.
    controller.setRoute(null);
    expect(controller.bounds).toBeNull();
  });

  it('follows a theme change', () => {
    const { layer, controller, readTokens } = setup();
    readTokens.mockReturnValue({ ...tokens, route: 'dark-route' });
    controller.refreshColours();
    expect(layer(LAYER_IDS.connectorLine).paint['line-color']).toBe('dark-route');
  });
});

describe('draw cost', () => {
  it('reads the colour tokens once per draw, not once per frame', () => {
    const { controller, clock, readTokens } = setup();
    controller.setRoute(loop);
    const afterStart = readTokens.mock.calls.length;
    for (let i = 0; i < 30; i++) clock.tick(60);
    expect(readTokens.mock.calls.length).toBe(afterStart);
    controller.replay();
    expect(readTokens.mock.calls.length).toBe(afterStart + 1);
  });

  it('writes only the two gradients per frame while not walking', () => {
    const { controller, clock, spies } = setup();
    controller.setRoute(loop);
    spies.setPaintProperty.mockClear();
    clock.tick(100);
    expect(spies.setPaintProperty).toHaveBeenCalledTimes(2);
    const props = spies.setPaintProperty.mock.calls.map((c) => c[1]);
    expect(props).toEqual(['line-gradient', 'line-gradient']);
  });

  it('writes the walked gradient too while walking, and no width or opacity per frame', () => {
    const { controller, clock, spies } = setup();
    controller.setRoute(loop);
    controller.setWalked(0.5);
    spies.setPaintProperty.mockClear();
    clock.tick(100);
    expect(spies.setPaintProperty).toHaveBeenCalledTimes(3);
    expect(spies.setPaintProperty.mock.calls.every((c) => c[1] === 'line-gradient')).toBe(true);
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
    expect(layer(LAYER_IDS.routeLine).paint['line-opacity']).toBe(0.65);
    expect(layer(LAYER_IDS.routeLine).paint['line-width']).toBe(3);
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

// -- S2 (accessibility audit): the remaining loop is a graphic the walker follows, so it needs
// 3:1 (WCAG 1.4.11) against what it sits on: the `route-casing` halo, in both themes.

const tokensCss = readFileSync(
  path.resolve(import.meta.dirname, '../../styles/tokens.css'),
  'utf8',
);

/** The value of `--ol-<name>` in the light `:root` block, or in the forced dark block. */
function tokenHex(name: string, theme: 'light' | 'dark'): string {
  const block =
    theme === 'light'
      ? tokensCss.split(":root[data-theme='dark']")[0]!
      : tokensCss.split(":root[data-theme='dark']")[1]!.split(":root[data-theme='light']")[0]!;
  const hit = new RegExp(`--ol-${name}:\\s*(#[0-9a-fA-F]{6});`).exec(block);
  if (!hit) throw new Error(`--ol-${name} not found for ${theme}`);
  return hit[1]!;
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = ([r, g, b]: number[]) => {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
};
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe('the remaining loop is readable (S2, WCAG 1.4.11)', () => {
  for (const theme of ['light', 'dark'] as const) {
    it(`${theme}: route at the remaining opacity is 3:1 against its casing`, () => {
      const route = rgb(tokenHex('route', theme));
      const casing = rgb(tokenHex('route-casing', theme));
      const shown = route.map(
        (c, i) => c * REMAINING_OPACITY + casing[i]! * (1 - REMAINING_OPACITY),
      );
      expect(contrast(shown, casing)).toBeGreaterThanOrEqual(3);
    });
  }

  it('is still paler and thinner than the walked part, so the two differ by more than colour', () => {
    expect(REMAINING_OPACITY).toBeLessThan(1);
    expect(REMAINING_LINE_WIDTH).toBeLessThan(5);
  });
});
