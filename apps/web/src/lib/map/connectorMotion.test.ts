import type { Line } from '@offlead/core';
import { describe, expect, it, vi } from 'vitest';
import {
  CONNECTOR_DRAW_MS,
  CONNECTOR_FADE_OUT_MS,
  CONNECTOR_FADE_REDUCED_MS,
  partialLine,
} from './connectorMotion';
import { easeInOut } from './motion';
import { CONNECTOR_OPACITY, LAYER_IDS, RouteController } from './routeLayer';
import { createClock, createFakeMap } from './test-map';

// M8: the bin line draws from the walker towards the bin, fades out when hidden, and (like the
// loops screen's connector, which has no motion) is whole after a style swap.

const tokens = { route: 'route', routeCasing: 'casing', primary: 'primary' };
const toBin: Line = [
  [-0.15, 51.46],
  [-0.147, 51.462],
];

function setup({ motion = true, reduced = false } = {}) {
  const fake = createFakeMap();
  const clock = createClock();
  const states = vi.fn();
  const controller = new RouteController(fake.map, {
    tokens: () => tokens,
    reducedMotion: () => reduced,
    now: clock.now,
    raf: clock.raf,
    cancelRaf: clock.cancelRaf,
    connectorMotion: () => motion,
    onConnectorMotion: states,
  });
  controller.install();
  const data = () =>
    fake.sources.get(LAYER_IDS.connectorSource)?.data as {
      features?: unknown[];
      geometry?: { coordinates: Line };
    };
  const opacity = () => fake.layer(LAYER_IDS.connectorLine).paint['line-opacity'] as number;
  /** How far along `toBin` the drawn line reaches (0 to 1), by latitude. */
  const reach = () => {
    const end = data().geometry?.coordinates.at(-1);
    return end ? (end[1]! - toBin[0]![1]!) / (toBin[1]![1]! - toBin[0]![1]!) : 0;
  };
  return { ...fake, clock, controller, states, data, opacity, reach };
}

describe('partialLine', () => {
  it('is the first share of a line, by distance, ending at that point', () => {
    const half = partialLine(toBin, 0.5);
    expect(half).toHaveLength(2);
    expect(half[0]).toEqual(toBin[0]);
    expect(half[1]![0]).toBeCloseTo(-0.1485, 4);
    expect(half[1]![1]).toBeCloseTo(51.461, 4);
    expect(partialLine(toBin, 1)).toBe(toBin);
    expect(partialLine(toBin, 0)).toEqual([toBin[0]]);
  });

  it('keeps the corners it has passed', () => {
    const bent: Line = [
      [0, 51],
      [0.01, 51],
      [0.01, 51.01],
    ];
    const most = partialLine(bent, 0.9);
    expect(most).toHaveLength(3);
    expect(most[1]).toEqual(bent[1]);
  });
});

describe('the bin line', () => {
  it('draws from the walker towards the bin over 600 ms, easing in and out', () => {
    const { controller, clock, reach, states, data } = setup();
    controller.setConnector(toBin);
    expect(states).toHaveBeenLastCalledWith('entering');
    // Nothing yet at the first frame: the line starts at the walker.
    expect(data()).toMatchObject({ features: [] });
    clock.tick(CONNECTOR_DRAW_MS / 2);
    expect(reach()).toBeCloseTo(easeInOut(0.5), 2);
    clock.tick(CONNECTOR_DRAW_MS / 2);
    expect(data()).toMatchObject({ geometry: { coordinates: toBin } });
    expect(states).toHaveBeenLastCalledWith('settled');
    expect(clock.pending).toBe(0);
  });

  it('follows the walker while it is shown, without drawing again', () => {
    const { controller, clock, data, states } = setup();
    controller.setConnector(toBin);
    clock.tick(CONNECTOR_DRAW_MS);
    states.mockClear();
    const moved: Line = [[-0.1499, 51.4601], toBin[1]!];
    controller.setConnector(moved);
    expect(data()).toMatchObject({ geometry: { coordinates: moved } });
    expect(states).not.toHaveBeenCalled();
    expect(clock.pending).toBe(0);
  });

  it('fades out over dur-quick, then leaves nothing in the source', () => {
    const { controller, clock, opacity, data, states } = setup();
    controller.setConnector(toBin);
    clock.tick(CONNECTOR_DRAW_MS);
    controller.setConnector(null);
    expect(states).toHaveBeenLastCalledWith('exiting');
    clock.tick(CONNECTOR_FADE_OUT_MS / 2);
    expect(opacity()).toBeCloseTo(CONNECTOR_OPACITY / 2, 2);
    expect(data()).toMatchObject({ geometry: { type: 'LineString' } });
    clock.tick(CONNECTOR_FADE_OUT_MS / 2);
    expect(data()).toMatchObject({ features: [] });
    expect(opacity()).toBeCloseTo(CONNECTOR_OPACITY, 5);
    expect(states).toHaveBeenLastCalledWith('settled');
  });

  it('draws again from the start when it is shown again while it fades', () => {
    const { controller, clock, reach } = setup();
    controller.setConnector(toBin);
    clock.tick(CONNECTOR_DRAW_MS);
    controller.setConnector(null);
    clock.tick(50);
    controller.setConnector(toBin);
    clock.tick(CONNECTOR_DRAW_MS / 4);
    expect(reach()).toBeLessThan(0.5);
    clock.tick(CONNECTOR_DRAW_MS);
    expect(reach()).toBeCloseTo(1, 3);
  });

  it('under reduced motion fades in whole and out, and never draws', () => {
    const { controller, clock, data, opacity } = setup({ reduced: true });
    controller.setConnector(toBin);
    expect(data()).toMatchObject({ geometry: { coordinates: toBin } });
    expect(opacity()).toBe(0);
    clock.tick(CONNECTOR_FADE_REDUCED_MS / 2);
    expect(opacity()).toBeCloseTo(CONNECTOR_OPACITY / 2, 2);
    clock.tick(CONNECTOR_FADE_REDUCED_MS);
    expect(opacity()).toBeCloseTo(CONNECTOR_OPACITY, 5);
    controller.setConnector(null);
    clock.tick(CONNECTOR_FADE_REDUCED_MS);
    expect(data()).toMatchObject({ features: [] });
  });

  it('is whole again after a style swap and stops with the controller', () => {
    const { controller, clock, reloadStyle, data, opacity } = setup();
    controller.setConnector(toBin);
    clock.tick(CONNECTOR_DRAW_MS);
    reloadStyle();
    expect(data()).toMatchObject({ geometry: { coordinates: toBin } });
    expect(opacity()).toBe(CONNECTOR_OPACITY);
    controller.setConnector(null);
    expect(clock.pending).toBe(1);
    controller.dispose();
    expect(clock.pending).toBe(0);
  });

  it('is left as it was for a connector with no motion (the loops screen)', () => {
    const { controller, clock, data } = setup({ motion: false });
    controller.setConnector(toBin);
    expect(data()).toMatchObject({ geometry: { coordinates: toBin } });
    expect(clock.pending).toBe(0);
    controller.setConnector(null);
    expect(data()).toMatchObject({ features: [] });
    expect(clock.pending).toBe(0);
  });
});
