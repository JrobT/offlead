// The route layers (DESIGN.md §1, "Map style"):
//
//   - route: a 5 px `route` line on a 9 px `route-casing`, round caps and joins;
//   - draw animation: `line-gradient` + `line-progress` (the source has
//     `lineMetrics: true`), 1.2–2.0 s by length, `ease-in-out`; instant under
//     reduced motion;
//   - while walking: the remaining loop is `route` at 65 % opacity and 3 px on the
//     9 px casing, the walked part is full `route` at 5 px over it, and a position
//     dot (12 px `route`, 2.5 px `route-casing`) marks the walker;
//   - track: the recorded history line, `primary` at 4 px;
//   - connector: a faint dashed `route` line (3 px, 75 %, no casing) from the walker to where
//     a loop starts, when that is some way off (decision 67), or to the nearest bin (T35); under
//     the route. The loops screen's is never animated; the bin line (`connectorMotion`) draws from
//     the walker towards the bin and fades out (M8, connectorMotion.ts);
//   - start / end marker: a 12 px `primary` dot inside a 2.5 px casing.
//
// A RouteController owns the state, and re-installs the layers when the style
// is swapped (theme change, basemap fallback), because MapLibre drops custom
// sources and layers with the old style.
import type { ExpressionSpecification, Map as MapLibreMap } from 'maplibre-gl';
import type { Line, Position } from '@offlead/core';
import { lineBounds, lineFeature, lineLengthMeters, routeEnds, type Bounds } from './lines';
import {
  CONNECTOR_DRAW_MS,
  CONNECTOR_FADE_OUT_MS,
  CONNECTOR_FADE_REDUCED_MS,
  partialLine,
  type ConnectorMotionState,
} from './connectorMotion';
import { easeInOut, mapMs, routeDrawDuration } from './motion';
import type { RouteTokens } from './tokens';

export const ROUTE_LINE_WIDTH = 5;
export const ROUTE_CASING_WIDTH = 9;
export const TRACK_LINE_WIDTH = 4;
export const MARKER_DIAMETER = 12;
export const MARKER_CASING = 2.5;
/** While walking, the remaining loop: thinner and paler than the walked part. */
export const REMAINING_OPACITY = 0.65;
export const REMAINING_LINE_WIDTH = 3;
export const POSITION_DIAMETER = 12;
export const POSITION_CASING = 2.5;
/** The walker-to-loop connector: thinner and fainter than the route, and dashed. */
export const CONNECTOR_LINE_WIDTH = 3;
export const CONNECTOR_OPACITY = 0.75;
/** Dash and gap, in line widths (MapLibre's unit for `line-dasharray`). */
export const CONNECTOR_DASH: [number, number] = [2, 1.5];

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
  connectorSource: 'offlead-connector',
  connectorLine: 'offlead-connector-line',
  positionSource: 'offlead-position',
  positionCasing: 'offlead-position-casing',
  positionDot: 'offlead-position-dot',
} as const;

const NOTHING = 'transparent';
/** How soft the leading edge is, as a share of the line: about one texel of the 256 px ramp. */
export const GRADIENT_EDGE = 1e-4;

/**
 * A `line-gradient` that shows `colour` for the first `progress` of the line
 * (0 → nothing, 1 → all of it). Every frame of the draw is one of these.
 *
 * Always an `interpolate` over `line-progress`: MapLibre bakes a gradient into a
 * 256 px colour ramp, and a `step` forces it to a far larger texture, which is
 * slow to rebuild every frame on a low-end GPU.
 */
export function progressGradient(colour: string, progress: number): ExpressionSpecification {
  const p = Math.min(1, Math.max(0, progress));
  if (p >= 1 - GRADIENT_EDGE)
    return ['interpolate', ['linear'], ['line-progress'], 0, colour, 1, colour];
  if (p <= 0) return ['interpolate', ['linear'], ['line-progress'], 0, NOTHING, 1, NOTHING];
  return [
    'interpolate',
    ['linear'],
    ['line-progress'],
    0,
    colour,
    p,
    colour,
    p + GRADIENT_EDGE,
    NOTHING,
    1,
    NOTHING,
  ];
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
  /**
   * True when the connector is the bin line: it draws towards the bin when it appears and fades
   * out when it goes (M8). Read each time the connector changes; default false (the loops
   * screen's connector just appears and goes).
   */
  connectorMotion?: () => boolean;
  /** Where the bin line's motion is, for the e2e tests (`data-connector-motion`). */
  onConnectorMotion?: (state: ConnectorMotionState) => void;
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
  /** Where the walker is, or null. */
  private position: Position | null = null;
  /** A dashed line from the walker to where the route starts, or null. */
  private connector: Line | null = null;
  /**
   * What the connector layer shows: the connector, or while it fades out the line that was
   * there; `connectorDrawn` of it (0-1, by length) at `connectorFade` of its opacity. 1 and 1
   * at rest.
   */
  private connectorShown: Line | null = null;
  private connectorDrawn = 1;
  private connectorFade = 1;
  private connectorFadeApplied = 1;
  private connectorFrame: number | null = null;
  /** The colour tokens, read once per install / refresh / draw, never per frame. */
  private colours: RouteTokens | null = null;
  /** Whether the walked layer currently shows anything (so it is cleared once, not every frame). */
  private walkedShown = false;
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
    const tokens = this.readColours();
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
    if (!map.getSource(LAYER_IDS.connectorSource)) {
      // Under the route, so the loop draws over its end.
      map.addSource(LAYER_IDS.connectorSource, { type: 'geojson', data: emptyLine() });
      map.addLayer({
        id: LAYER_IDS.connectorLine,
        type: 'line',
        source: LAYER_IDS.connectorSource,
        layout: { 'line-cap': 'butt', 'line-join': 'round' },
        paint: {
          'line-color': tokens.route,
          'line-width': CONNECTOR_LINE_WIDTH,
          'line-opacity': CONNECTOR_OPACITY,
          // The bin line's fade is driven frame by frame (M8); MapLibre's own 300 ms paint
          // transition would only make it late.
          'line-opacity-transition': { duration: 0, delay: 0 },
          'line-dasharray': CONNECTOR_DASH,
        },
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
    if (!map.getSource(LAYER_IDS.positionSource)) {
      map.addSource(LAYER_IDS.positionSource, { type: 'geojson', data: emptyPoints() });
      map.addLayer({
        id: LAYER_IDS.positionCasing,
        type: 'circle',
        source: LAYER_IDS.positionSource,
        paint: {
          'circle-radius': POSITION_DIAMETER / 2 + POSITION_CASING,
          'circle-color': tokens.routeCasing,
        },
      });
      map.addLayer({
        id: LAYER_IDS.positionDot,
        type: 'circle',
        source: LAYER_IDS.positionSource,
        paint: { 'circle-radius': POSITION_DIAMETER / 2, 'circle-color': tokens.route },
      });
    }
    const first = !this.installedOnce;
    this.installedOnce = true;
    this.applyData();
    this.applyState();
    this.applyGradients();
    this.applyConnectorFade(true);
    if (first && this.pendingDraw) {
      const { animate } = this.pendingDraw;
      this.pendingDraw = null;
      this.draw(animate);
    }
  }

  /** Re-reads the colour tokens (after a theme change). */
  refreshColours(): void {
    if (this.disposed || !this.map.getLayer(LAYER_IDS.routeLine)) return;
    const tokens = this.readColours();
    this.map.setPaintProperty(LAYER_IDS.trackLine, 'line-color', tokens.primary);
    this.map.setPaintProperty(LAYER_IDS.connectorLine, 'line-color', tokens.route);
    this.map.setPaintProperty(LAYER_IDS.endCasing, 'circle-color', tokens.routeCasing);
    this.map.setPaintProperty(LAYER_IDS.endDot, 'circle-color', tokens.primary);
    this.map.setPaintProperty(LAYER_IDS.positionCasing, 'circle-color', tokens.routeCasing);
    this.map.setPaintProperty(LAYER_IDS.positionDot, 'circle-color', tokens.route);
    this.applyGradients();
  }

  setRoute(line: Line | null, { animate = true }: SetRouteOptions = {}): void {
    this.cancelAnimation();
    this.pendingDraw = null;
    this.line = line && line.length >= 2 ? line : null;
    this.applyData();
    if (!this.line) {
      this.drawn = 1;
      this.applyGradients();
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

  /**
   * Shows the walked part (0–1) in full colour over the remaining loop, which turns
   * thin and pale; null goes back to the plain route.
   */
  setWalked(fraction: number | null): void {
    this.walked = fraction === null ? null : Math.min(1, Math.max(0, fraction));
    this.applyState();
    this.applyGradients();
  }

  /** Puts the position dot on the map, or removes it with null. */
  setPosition(position: Position | null): void {
    this.position = position;
    this.applyData();
  }

  setTrack(line: Line | null): void {
    this.track = line && line.length >= 2 ? line : null;
    this.applyData();
  }

  /**
   * Draws the dashed connector, or removes it with null. With `connectorMotion` (the bin line) a
   * connector that appears draws from its first point towards its last over 600 ms, one that
   * goes fades out over `dur-quick`, and one that is already shown (the walker moves) just
   * follows; reduced motion fades it in and out over 150 ms instead of drawing.
   */
  setConnector(line: Line | null): void {
    const next = line && line.length >= 2 ? line : null;
    const was = this.connector;
    this.connector = next;
    if (!this.options.connectorMotion?.()) {
      this.stopConnectorMotion();
      this.connectorShown = next;
      this.connectorDrawn = 1;
      this.connectorFade = 1;
      this.applyData();
      this.applyConnectorFade();
      return;
    }
    if (next) {
      this.connectorShown = next;
      if (was === null) this.animateConnector(this.options.reducedMotion() ? 'in' : 'draw');
      else this.applyConnector();
    } else if (was !== null) {
      this.animateConnector('out');
    }
  }

  /** Bounds of the current route, and of the connector with it: framing shows both. */
  get bounds(): Bounds | null {
    if (!this.line) return null;
    return this.connector ? lineBounds([...this.line, ...this.connector]) : lineBounds(this.line);
  }

  /** Length of the current route in metres (0 when there is none). */
  get routeLengthMeters(): number {
    return this.line ? lineLengthMeters(this.line) : 0;
  }

  dispose(): void {
    this.disposed = true;
    this.cancelAnimation();
    this.stopConnectorMotion();
    this.map.off('style.load', this.onStyleLoad);
  }

  // -- internals ------------------------------------------------------------

  private draw(animate: boolean): void {
    if (!animate || this.options.reducedMotion()) {
      this.drawn = 1;
      this.applyGradients();
      this.options.onState?.('drawn');
      return;
    }
    const duration = mapMs(routeDrawDuration(this.routeLengthMeters));
    const start = this.now();
    this.drawn = 0;
    this.readColours(); // once per draw (the theme may have changed), not per frame
    this.applyGradients();
    this.options.onState?.('drawing');
    const step = (time: number) => {
      const t = Math.min(1, (time - start) / duration);
      this.drawn = easeInOut(t);
      this.applyGradients();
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

  /** Plays the bin line's draw (`draw`), fade in (`in`, reduced motion) or fade out (`out`). */
  private animateConnector(kind: 'draw' | 'in' | 'out'): void {
    this.stopConnectorMotion();
    const duration = mapMs(
      kind === 'draw'
        ? CONNECTOR_DRAW_MS
        : kind === 'in' || this.options.reducedMotion()
          ? CONNECTOR_FADE_REDUCED_MS
          : CONNECTOR_FADE_OUT_MS,
    );
    const start = this.now();
    this.connectorDrawn = kind === 'draw' ? 0 : 1;
    this.connectorFade = kind === 'in' ? 0 : 1;
    this.applyConnector();
    this.options.onConnectorMotion?.(kind === 'out' ? 'exiting' : 'entering');
    const step = (time: number) => {
      const t = Math.min(1, Math.max(0, (time - start) / duration));
      if (kind === 'draw') this.connectorDrawn = easeInOut(t);
      else this.connectorFade = kind === 'in' ? t : 1 - t;
      if (t >= 1 && kind === 'out') {
        // Gone: nothing is left in the source.
        this.connectorShown = null;
        this.connectorDrawn = 1;
        this.connectorFade = 1;
      }
      this.applyConnector();
      if (t < 1) {
        this.connectorFrame = this.raf(step);
      } else {
        this.connectorFrame = null;
        this.options.onConnectorMotion?.('settled');
      }
    };
    this.connectorFrame = this.raf(step);
  }

  /** Stops the bin line's motion where it is (a new one starts, or the map goes away). */
  private stopConnectorMotion(): void {
    if (this.connectorFrame === null) return;
    this.cancelRaf(this.connectorFrame);
    this.connectorFrame = null;
    this.options.onConnectorMotion?.('settled');
  }

  /** The connector layer's data and opacity: all that is written on a frame of its motion. */
  private applyConnector(): void {
    const source = this.map.getSource(LAYER_IDS.connectorSource);
    if (!source) return;
    setData(source, this.connectorData());
    this.applyConnectorFade();
  }

  private connectorData() {
    const shown = this.connectorShown;
    if (!shown || this.connectorDrawn <= 0) return emptyLine();
    return lineFeature(this.connectorDrawn >= 1 ? shown : partialLine(shown, this.connectorDrawn));
  }

  private applyConnectorFade(force = false): void {
    if (!force && this.connectorFade === this.connectorFadeApplied) return;
    if (!this.map.getLayer(LAYER_IDS.connectorLine)) return;
    this.connectorFadeApplied = this.connectorFade;
    this.map.setPaintProperty(
      LAYER_IDS.connectorLine,
      'line-opacity',
      CONNECTOR_OPACITY * this.connectorFade,
    );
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
    setData(map.getSource(LAYER_IDS.connectorSource), this.connectorData());
    const ends = this.line ? routeEnds(this.line) : null;
    setData(map.getSource(LAYER_IDS.endsSource), ends ? endFeatures(ends) : emptyPoints());
    setData(
      map.getSource(LAYER_IDS.positionSource),
      this.position
        ? {
            type: 'Feature',
            properties: {},
            geometry: { type: 'Point', coordinates: this.position },
          }
        : emptyPoints(),
    );
  }

  private readColours(): RouteTokens {
    this.colours = this.options.tokens();
    return this.colours;
  }

  /** Line width and opacity: they change only when walking starts or stops. */
  private applyState(): void {
    const { map } = this;
    if (!map.getLayer(LAYER_IDS.routeLine)) return;
    const walking = this.walked !== null;
    map.setPaintProperty(
      LAYER_IDS.routeLine,
      'line-width',
      walking ? REMAINING_LINE_WIDTH : ROUTE_LINE_WIDTH,
    );
    map.setPaintProperty(LAYER_IDS.routeLine, 'line-opacity', walking ? REMAINING_OPACITY : 1);
  }

  /** The gradients: the only paint written on every frame of the draw. */
  private applyGradients(): void {
    const { map } = this;
    if (!map.getLayer(LAYER_IDS.routeLine)) return;
    const tokens = this.colours ?? this.readColours();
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
    // The walked part is never drawn further than the route itself.
    const walked = this.walked === null ? 0 : Math.min(this.walked, drawn);
    if (this.walked !== null || this.walkedShown) {
      map.setPaintProperty(
        LAYER_IDS.routeWalked,
        'line-gradient',
        progressGradient(tokens.route, walked),
      );
    }
    this.walkedShown = this.walked !== null;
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
