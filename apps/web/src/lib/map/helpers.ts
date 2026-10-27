// Map helpers that screens call: flyToLoop, fitLine, setRoute. They take the
// MapLibre map, so they work on any map the WalkMap created (and on a fake in
// the unit tests).
import type { Map as MapLibreMap, PaddingOptions } from 'maplibre-gl';
import type { Line } from '@offlead/core';
import { lineBounds, toLine, type Bounds, type LineInput } from './lines';
import { FLY_DURATION_MS, prefersReducedMotion } from './motion';
import { RouteController, type SetRouteOptions } from './routeLayer';

export interface CameraOptions {
  /** Space to keep clear (for a bottom sheet, say). Default 48 px all round. */
  padding?: number | PaddingOptions;
  maxZoom?: number;
  /** Overrides the system setting; tests and the dev page use it. */
  reducedMotion?: boolean;
}

export const DEFAULT_PADDING = 48;
export const DEFAULT_MAX_ZOOM = 17;

/**
 * Flies the map to a loop over 600 ms (DESIGN.md §5). With reduced motion the
 * map jumps there instead.
 */
export function flyToLoop(map: MapLibreMap, bounds: Bounds, options: CameraOptions = {}): void {
  const camera = map.cameraForBounds(bounds, {
    padding: options.padding ?? DEFAULT_PADDING,
    maxZoom: options.maxZoom ?? DEFAULT_MAX_ZOOM,
  });
  if (!camera) return;
  const reduced = options.reducedMotion ?? prefersReducedMotion();
  if (reduced) {
    map.jumpTo(camera);
    return;
  }
  map.flyTo({
    ...camera,
    duration: FLY_DURATION_MS,
    // We handle reduced motion ourselves (above); don't let MapLibre cancel the
    // fly a second time with its own check.
    essential: true,
  });
}

/** Frames a line straight away (no animation): for the first view of a route. */
export function fitLine(map: MapLibreMap, line: LineInput, options: CameraOptions = {}): void {
  const bounds = lineBounds(toLine(line));
  if (!bounds) return;
  map.fitBounds(bounds, {
    padding: options.padding ?? DEFAULT_PADDING,
    maxZoom: options.maxZoom ?? DEFAULT_MAX_ZOOM,
    duration: 0,
  });
}

// One route controller per map, created by the WalkMap.
const controllers = new WeakMap<MapLibreMap, RouteController>();

export function registerRouteController(map: MapLibreMap, controller: RouteController): void {
  controllers.set(map, controller);
}

export function routeControllerFor(map: MapLibreMap): RouteController {
  const controller = controllers.get(map);
  if (!controller) throw new Error('This map has no route layer (was it created by <WalkMap>?)');
  return controller;
}

/**
 * Shows a route on the map: the 5 px line on its casing, drawn over 1.2–2.0 s
 * (instantly with reduced motion). Pass null to clear it.
 */
export function setRoute(
  map: MapLibreMap,
  route: LineInput | null,
  options: SetRouteOptions = {},
): Line | null {
  const line = route === null ? null : toLine(route);
  routeControllerFor(map).setRoute(line, options);
  return line;
}
