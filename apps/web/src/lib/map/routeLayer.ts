// The route layers (DESIGN.md §1, "Map style"):
//
//   - route: a 5 px `route` line on a 9 px `route-casing`, round caps and joins;
//   - draw animation: `line-gradient` + `line-progress` (the source has
//     `lineMetrics: true`), 1.2–2.0 s by length, `ease-in-out`; instant under
//     reduced motion;
//   - walked part: the planned loop drops to 70 % opacity and the walked part
//     is drawn over it in full `route` colour;
//   - track: the recorded history line, `primary` at 4 px;
//   - start / end marker: a 12 px `primary` dot inside a 2.5 px casing.
//
// A RouteController owns the state, and re-installs the layers when the style
// is swapped (theme change, basemap fallback), because MapLibre drops custom
// sources and layers with the old style.
import type { ExpressionSpecification, Map as MapLibreMap } from 'maplibre-gl';
import type { Line } from '@offlead/core';
import { lineBounds, lineFeature, lineLengthMeters, routeEnds, type Bounds } from './lines';
import { easeInOut, routeDrawDuration } from './motion';
import type { RouteTokens } from './tokens';

export const ROUTE_LINE_WIDTH = 5;
export const ROUTE_CASING_WIDTH = 9;
export const TRACK_LINE_WIDTH = 4;
export const MARKER_DIAMETER = 12;
export const MARKER_CASING = 2.5;
export const PLANNED_OPACITY_WHILE_WALKING = 0.7;

export const LAYER_IDS = {
  routeSource: 'offlead-route',
  routeCasing: 'offlead-route-casing',
  routeLine: 'offlead-route-line',
  routeWalked: 'offlead-route-walked',
  endsSource: 'offlead-route-ends',
  endCasing: 'offlead-route-end-casing',
  endDot: 'offlead-route-end-dot',
  trackSource: 'offlead-track',
  trackLine: 'offlead-track-line',
} as const;

const NOTHING = 'transparent';

/**
 * A `line-gradient` that shows `colour` for the first `progress` of the line
 * (0 → nothing, 1 → all of it). Every frame of the draw is one of these.
 */
export function progressGradient(colour: string, progress: number): ExpressionSpecification {
  const p = Math.min(1, Math.max(0, progress));
  if (p >= 1) return ['interpolate', ['linear'], ['line-progress'], 0, colour, 1, colour];
  if (p <= 0) return ['interpolate', ['linear'], ['line-progress'], 0, NOTHING, 1, NOTHING];
  return ['step', ['line-progress'], colour, p, NOTHING];
}

export interface RouteControllerOptions {
  tokens: () => RouteTokens;
  reducedMotion: () => boolean;
  /** Injected for tests; default to the browser's. */
  now?: () => number;
  raf?: (cb: (time: number) => void) => number;
  cancelRaf?: (id: number) => void;
  /** Called when the draw state changes: for the dev page and the e2e tests. */
  onState?: (state: 'idle' | 'drawing' | 'drawn') => void;
}

export interface SetRouteOptions {
  /** Draw the route over time. Default true; forced off under reduced motion. */
  animate?: boolean;
}

export class RouteController {
  private line: Line | null = null;
  private track: Line | null = null;
  /** How much of the route is drawn (0–1). */
  private drawn = 1;
  /** How much has been walked (0–1), or null when not walking. */
  private walked: number | null = null;
  private frame: number | null = null;
  private disposed = false;
  /** True once the layers have been added at least once. */
  private installedOnce = false;
  /** A draw asked for before the layers existed: (animate?) or null. */
  private pendingDraw: { animate: boolean } | null = null;
  private readonly now: () => number;
  private readonly raf: (cb: (time: number) => void) => number;
  private readonly cancelRaf: (id: number) => void;

  constructor(
    private readonly map: MapLibreMap,
    private readonly options: RouteControllerOptions,
  ) {
    this.now = options.now ?? (() => performance.now());
    this.raf = options.raf ?? ((cb) => requestAnimationFrame(cb));
    this.cancelRaf = options.cancelRaf ?? ((id) => cancelAnimationFrame(id));
    // Create the controller right after `new Map()`: the first style.load (and
    // every later one, after a style swap) then installs the layers.
    map.on('style.load', this.onStyleLoad);
  }

  private onStyleLoad = () => this.install();

  /** Adds the sources and layers (again, after a style swap) and applies the state. */
  install(): void {
    if (this.disposed) return;
    const map = this.map;
    const tokens = this.options.tokens();
    if (!map.getSource(LAYER_IDS.trackSource)) {
      map.addSource(LAYER_IDS.trackSource, { type: 'geojson', data: emptyLine() });
      map.addLayer({
        id: LAYER_IDS.trackLine,
        type: 'line',
        source: LAYER_IDS.trackSource,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': tokens.primary, 'line-width': TRACK_LINE_WIDTH },
      });
    }
    if (!map.getSource(LAYER_IDS.routeSource)) {
      // lineMetrics is what makes `line-progress` (and so the draw) possible.
      map.addSource(LAYER_IDS.routeSource, {
        type: 'geojson',
        data: emptyLine(),
        lineMetrics: true,
      });
      const layout = { 'line-cap': 'round', 'line-join': 'round' } as const;
      map.addLayer({
        id: LAYER_IDS.routeCasing,
        type: 'line',
        source: LAYER_IDS.routeSource,
        layout,
        paint: {
          'line-width': ROUTE_CASING_WIDTH,
          'line-gradient': progressGradient(tokens.routeCasing, 0),
        },
      });
      map.addLayer({
        id: LAYER_IDS.routeLine,
        type: 'line',
        source: LAYER_IDS.routeSource,
        layout,
        paint: {
          'line-width': ROUTE_LINE_WIDTH,
          'line-gradient': progressGradient(tokens.route, 0),
        },
      });
      map.addLayer({
        id: LAYER_IDS.routeWalked,
        type: 'line',
        source: LAYER_IDS.routeSource,
        layout,
        paint: {
          'line-width': ROUTE_LINE_WIDTH,
          'line-gradient': progressGradient(tokens.route, 0),
        },
      });
    }
    if (!map.getSource(LAYER_IDS.endsSource)) {
      map.addSource(LAYER_IDS.endsSource, { type: 'geojson', data: emptyPoints() });
      map.addLayer({
        id: LAYER_IDS.endCasing,
        type: 'circle',
        source: LAYER_IDS.endsSource,
        paint: {
          'circle-radius': MARKER_DIAMETER / 2 + MARKER_CASING,
          'circle-color': tokens.routeCasing,
        },
      });
      map.addLayer({
        id: LAYER_IDS.endDot,
        type: 'circle',
        source: LAYER_IDS.endsSource,
        paint: { 'circle-radius': MARKER_DIAMETER / 2, 'circle-color': tokens.primary },
      });
    }
    const first = !this.installedOnce;
    this.installedOnce = true;
    this.applyData();
    this.applyPaint();
    if (first && this.pendingDraw) {
      const { animate } = this.pendingDraw;
      this.pendingDraw = null;
      this.draw(animate);
    }
  }

  /** Re-reads the colour tokens (after a theme change). */
  refreshColours(): void {
    if (this.disposed || !this.map.getLayer(LAYER_IDS.routeLine)) return;
    const tokens = this.options.tokens();
    this.map.setPaintProperty(LAYER_IDS.trackLine, 'line-color', tokens.primary);
    this.map.setPaintProperty(LAYER_IDS.endCasing, 'circle-color', tokens.routeCasing);
    this.map.setPaintProperty(LAYER_IDS.endDot, 'circle-color', tokens.primary);
    this.applyPaint();
  }

  setRoute(line: Line | null, { animate = true }: SetRouteOptions = {}): void {
    this.cancelAnimation();
    this.pendingDraw = null;
    this.line = line && line.length >= 2 ? line : null;
    this.applyData();
    if (!this.line) {
      this.drawn = 1;
      this.applyPaint();
      this.options.onState?.('idle');
      return;
    }
    if (!this.installedOnce) {
      // The style is still loading: draw as soon as the layers exist.
      this.pendingDraw = { animate };
      this.drawn = 0;
      return;
    }
    this.draw(animate);
  }

  /** Draws the current route again from the start (the dev page's "Replay"). */
  replay(): void {
    this.cancelAnimation();
    if (!this.line) return;
    if (!this.installedOnce) {
      this.pendingDraw = { animate: true };
      return;
    }
    this.draw(true);
  }

  /** Shows the walked part (0–1) over the planned loop, or hides it with null. */
  setWalked(fraction: number | null): void {
    this.walked = fraction === null ? null : Math.min(1, Math.max(0, fraction));
    this.applyPaint();
  }

  setTrack(line: Line | null): void {
    this.track = line && line.length >= 2 ? line : null;
    this.applyData();
  }

  /** Bounds of the current route. */
  get bounds(): Bounds | null {
    return this.line ? lineBounds(this.line) : null;
  }

  /** Length of the current route in metres (0 when there is none). */
  get routeLengthMeters(): number {
    return this.line ? lineLengthMeters(this.line) : 0;
  }

  dispose(): void {
    this.disposed = true;
    this.cancelAnimation();
    this.map.off('style.load', this.onStyleLoad);
  }

  // -- internals ------------------------------------------------------------

  private draw(animate: boolean): void {
    if (!animate || this.options.reducedMotion()) {
      this.drawn = 1;
      this.applyPaint();
      this.options.onState?.('drawn');
      return;
    }
    const duration = routeDrawDuration(this.routeLengthMeters);
    const start = this.now();
    this.drawn = 0;
    this.applyPaint();
    this.options.onState?.('drawing');
    const step = (time: number) => {
      const t = Math.min(1, (time - start) / duration);
      this.drawn = easeInOut(t);
      this.applyPaint();
      if (t < 1) {
        this.frame = this.raf(step);
      } else {
        this.frame = null;
        this.options.onState?.('drawn');
      }
    };
    this.frame = this.raf(step);
  }

  private cancelAnimation(): void {
    if (this.frame !== null) this.cancelRaf(this.frame);
    this.frame = null;
  }

  private applyData(): void {
    const { map } = this;
    const route = map.getSource(LAYER_IDS.routeSource);
    if (!route) return;
    setData(route, this.line ? lineFeature(this.line) : emptyLine());
    setData(
      map.getSource(LAYER_IDS.trackSource),
      this.track ? lineFeature(this.track) : emptyLine(),
    );
    const ends = this.line ? routeEnds(this.line) : null;
    setData(map.getSource(LAYER_IDS.endsSource), ends ? endFeatures(ends) : emptyPoints());
  }

  private applyPaint(): void {
    const { map } = this;
    if (!map.getLayer(LAYER_IDS.routeLine)) return;
    const tokens = this.options.tokens();
    const drawn = this.line ? this.drawn : 0;
    map.setPaintProperty(
      LAYER_IDS.routeCasing,
      'line-gradient',
      progressGradient(tokens.routeCasing, drawn),
    );
    map.setPaintProperty(
      LAYER_IDS.routeLine,
      'line-gradient',
      progressGradient(tokens.route, drawn),
    );
    map.setPaintProperty(
      LAYER_IDS.routeLine,
      'line-opacity',
      this.walked === null ? 1 : PLANNED_OPACITY_WHILE_WALKING,
    );
    // The walked part is never drawn further than the route itself.
    const walked = this.walked === null ? 0 : Math.min(this.walked, drawn);
    map.setPaintProperty(
      LAYER_IDS.routeWalked,
      'line-gradient',
      progressGradient(tokens.route, walked),
    );
  }
}

// -- GeoJSON helpers ---------------------------------------------------------

type Settable = { setData?: (data: unknown) => unknown } | undefined;

function setData(source: unknown, data: unknown): void {
  (source as Settable)?.setData?.(data);
}

function emptyLine() {
  return { type: 'FeatureCollection' as const, features: [] };
}

function emptyPoints() {
  return { type: 'FeatureCollection' as const, features: [] };
}

function endFeatures(ends: NonNullable<ReturnType<typeof routeEnds>>) {
  const point = (coordinates: [number, number], role: string) => ({
    type: 'Feature' as const,
    properties: { role },
    geometry: { type: 'Point' as const, coordinates },
  });
  return {
    type: 'FeatureCollection' as const,
    features: [point(ends.start, 'start'), ...(ends.end ? [point(ends.end, 'end')] : [])],
  };
}
