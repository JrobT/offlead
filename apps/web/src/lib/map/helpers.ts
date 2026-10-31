// Map helpers that screens call: flyToLoop, fitLine, setRoute. They take the
// MapLibre map, so they work on any map the WalkMap created (and on a fake in
// the unit tests).
import type { Map as MapLibreMap, PaddingOptions } from 'maplibre-gl';
import type { Line } from '@offlead/core';
import { lineBounds, toLine, type Bounds, type LineInput } from './lines';
import { FLY_DURATION_MS, mapMs, prefersReducedMotion } from './motion';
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
/** However much padding a screen asks for, this much of the map is left to frame a loop in. */
export const MIN_FRAME_PX = 48;

export interface Sides {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** A number (all four sides) or a partial `PaddingOptions`, as four numbers. */
export function paddingSides(
  padding: number | PaddingOptions | undefined = DEFAULT_PADDING,
): Sides {
  if (typeof padding === 'number') {
    return { top: padding, right: padding, bottom: padding, left: padding };
  }
  return {
    top: padding.top ?? 0,
    right: padding.right ?? 0,
    bottom: padding.bottom ?? 0,
    left: padding.left ?? 0,
  };
}

/**
 * The padding to frame a route with: what the screen asked for, plus `extraBottom` (the map's own
 * credit line, which sits over the bottom edge), pulled in if the sides together would leave less
 * than `MIN_FRAME_PX` to frame in. MapLibre refuses to fit bounds in no space at all, and at 200%
 * text a bottom sheet leaves a strip of only about 90 px. Top gives way first (it holds a button
 * row the route can pass beside) and the bottom, which is the sheet, last; left and right give way
 * together.
 */
export function framePadding(
  padding: number | PaddingOptions | undefined,
  {
    extraBottom = 0,
    width = 0,
    height = 0,
  }: { extraBottom?: number; width?: number; height?: number },
): Sides {
  const sides = paddingSides(padding);
  sides.bottom += extraBottom;
  if (height > 0) {
    const room = Math.max(0, height - MIN_FRAME_PX);
    if (sides.top + sides.bottom > room) {
      sides.bottom = Math.min(sides.bottom, room);
      sides.top = room - sides.bottom;
    }
  }
  if (width > 0) {
    const room = Math.max(0, width - MIN_FRAME_PX);
    const used = sides.left + sides.right;
    if (used > room) {
      const k = room / used;
      sides.left = Math.floor(sides.left * k);
      sides.right = Math.floor(sides.right * k);
    }
  }
  return sides;
}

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
    duration: mapMs(FLY_DURATION_MS),
    // We handle reduced motion ourselves (above); don't let MapLibre cancel the
    // fly a second time with its own check.
    essential: true,
  });
}

/** Frames bounds straight away (no animation). */
export function fitBoundsTo(map: MapLibreMap, bounds: Bounds, options: CameraOptions = {}): void {
  map.fitBounds(bounds, {
    padding: options.padding ?? DEFAULT_PADDING,
    maxZoom: options.maxZoom ?? DEFAULT_MAX_ZOOM,
    duration: 0,
  });
}

/** Frames a line straight away (no animation): for the first view of a route. */
export function fitLine(map: MapLibreMap, line: LineInput, options: CameraOptions = {}): void {
  const bounds = lineBounds(toLine(line));
  if (bounds) fitBoundsTo(map, bounds, options);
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
