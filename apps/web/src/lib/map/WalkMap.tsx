// <WalkMap>: the app's map. Import it from './index' (lazy, its own chunk);
// this file pulls in MapLibre and must never be imported statically.
import { addProtocol, Map as MapLibreMap, setWorkerUrl } from 'maplibre-gl';
// MapLibre 6 is an ES module whose worker is a separate file. Bundled, the
// worker is no longer next to the library, so hand MapLibre its URL explicitly.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import {
  BasemapFailover,
  fallbackStyle,
  primaryStyle,
  PRIMARY_SOURCE_ID,
  type BasemapStatus,
  type MapFallback,
} from './basemap';
import {
  DEFAULT_PADDING,
  fitLine as fitLineOn,
  flyToLoop as flyToLoopOn,
  registerRouteController,
  type CameraOptions,
} from './helpers';
import { lineBounds, toLine, type Bounds, type LineInput } from './lines';
import { prefersReducedMotion } from './motion';
import { RouteController, type SetRouteOptions } from './routeLayer';
import { readRouteTokens, resolveTheme, watchTheme, type ResolvedTheme } from './tokens';

setWorkerUrl(workerUrl);

/** London, zoomed out: where an empty map starts. */
const DEFAULT_VIEW = { center: [-0.15, 51.5] as [number, number], zoom: 11 };

export interface WalkMapHandle {
  /** The MapLibre map, for anything the helpers don't cover. */
  readonly map: MapLibreMap | null;
  setRoute(route: LineInput | null, options?: SetRouteOptions): void;
  /** Draws the current route again from its start. */
  replayDraw(): void;
  /** Flies to the bounds, or to the current route when none are given. */
  flyToLoop(bounds?: Bounds, options?: CameraOptions): void;
  fitLine(line: LineInput, options?: CameraOptions): void;
  /** 0–1: shows the walked part over the planned loop; null hides it. */
  setWalked(fraction: number | null): void;
  /** The recorded track (history), drawn in `primary`. */
  setTrack(track: LineInput | null): void;
}

export interface WalkMapProps {
  ref?: Ref<WalkMapHandle>;
  className?: string;
  /** The loop to show. A new value frames it (the first one jumps, later ones fly) and draws it. */
  route?: LineInput | null;
  /** Draw the route over time (default). Always instant under reduced motion. */
  animateRoute?: boolean;
  /** Frame the route when it changes (default). */
  fit?: boolean;
  /** 0–1: the walked part of the loop (the planned loop dims to 70 %). */
  walked?: number | null;
  /** A recorded track, for history screens. */
  track?: LineInput | null;
  /** Where to look until there is a route. */
  initialView?: { center: [number, number]; zoom: number };
  /** Space to keep clear when framing (a bottom sheet, say). */
  padding?: CameraOptions['padding'];
  /** Basemap to switch to, once, if OpenFreeMap fails to load. */
  fallback?: MapFallback | null;
  /**
   * Keeps the last frame readable, so headless screenshots and pixel checks see the map.
   * Off in the app (it costs a little GPU time); the dev page turns it on with ?capture=1.
   */
  preserveDrawingBuffer?: boolean;
  /** Overrides `prefers-reduced-motion` (tests and the dev page). */
  reducedMotion?: boolean;
  /** Extra credit line, e.g. "Contains OS data © Crown copyright and database right" in GB. */
  extraAttribution?: string;
  onBasemapStatus?: (status: BasemapStatus) => void;
  'aria-label'?: string;
}

export default function WalkMap({
  ref,
  className,
  route = null,
  animateRoute = true,
  fit = true,
  walked = null,
  track = null,
  initialView = DEFAULT_VIEW,
  padding = DEFAULT_PADDING,
  fallback = null,
  preserveDrawingBuffer = false,
  reducedMotion,
  extraAttribution,
  onBasemapStatus,
  'aria-label': ariaLabel = 'Map',
}: WalkMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const controllerRef = useRef<RouteController | null>(null);
  const [status, setStatus] = useState<BasemapStatus>('loading');
  const [theme, setTheme] = useState<ResolvedTheme>(() => resolveTheme());
  const [attribution, setAttribution] = useState(() => primaryStyle(resolveTheme()).attribution);
  const [routeState, setRouteState] = useState<'idle' | 'drawing' | 'drawn'>('idle');
  const [loaded, setLoaded] = useState(false);

  // The latest props, read by effects that must not re-run when they change.
  const live = useRef({ fallback, reducedMotion, padding, fit, animateRoute, onBasemapStatus });
  useEffect(() => {
    live.current = { fallback, reducedMotion, padding, fit, animateRoute, onBasemapStatus };
  });
  const statusRef = useRef<BasemapStatus>('loading');
  const themeRef = useRef(theme);
  const hadRoute = useRef(false);
  const initial = useRef({ initialView, route, walked, track, capture: preserveDrawingBuffer });

  const isReduced = () => live.current.reducedMotion ?? prefersReducedMotion();

  function changeStatus(next: BasemapStatus) {
    if (statusRef.current === next) return;
    statusRef.current = next;
    setStatus(next);
    live.current.onBasemapStatus?.(next);
  }

  // -- create and destroy the map --------------------------------------------
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const startTheme = resolveTheme();
    themeRef.current = startTheme;
    const first = primaryStyle(startTheme);
    statusRef.current = 'loading';
    hadRoute.current = false;

    const map = new MapLibreMap({
      container: el,
      style: first.style,
      center: initial.current.initialView.center,
      zoom: initial.current.initialView.zoom,
      attributionControl: false,
      // A walking map stays north-up and flat: no rotate or tilt gestures.
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      maxPitch: 0,
      renderWorldCopies: false,
      canvasContextAttributes: { antialias: true, preserveDrawingBuffer: initial.current.capture },
      // Cap the pixel ratio: it keeps panning smooth on mid-range phones.
      pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
      fadeDuration: isReduced() ? 0 : 300,
    });
    map.touchZoomRotate.disableRotation();
    mapRef.current = map;

    const controller = new RouteController(map, {
      tokens: () => readRouteTokens(),
      reducedMotion: isReduced,
      onState: setRouteState,
    });
    controllerRef.current = controller;
    registerRouteController(map, controller);

    // Basemap failure detection and the one-way switch to the fallback.
    const failover = new BasemapFailover({
      onFail: (reason) => {
        const fb = fallbackStyle(themeRef.current, live.current.fallback);
        if (!fb) {
          console.warn(`[map] basemap failed (${reason}); no fallback is configured`);
          changeStatus('failed');
          return;
        }
        console.warn(`[map] basemap failed (${reason}); switching to the fallback`);
        void (async () => {
          if (live.current.fallback?.pmtilesUrl) await registerPmtilesProtocol();
          if (mapRef.current !== map) return;
          changeStatus('fallback');
          setAttribution(fb.attribution);
          map.setStyle(fb.style, { diff: false });
        })();
      },
    });
    failover.start();
    map.on('error', (e) =>
      failover.recordError(e as unknown as Parameters<typeof failover.recordError>[0]),
    );
    map.on('sourcedata', (e) => {
      if (e.sourceId === PRIMARY_SOURCE_ID && 'tile' in e && e.tile) {
        failover.recordSuccess();
        if (statusRef.current === 'loading') changeStatus('primary');
      }
    });
    map.once('load', () => setLoaded(true));

    // Theme: follow the app's resolved theme (data-theme, else the system).
    const stopWatching = watchTheme((next) => {
      themeRef.current = next;
      setTheme(next);
      const onFallback = statusRef.current === 'fallback';
      const style = onFallback ? fallbackStyle(next, live.current.fallback) : primaryStyle(next);
      if (!style) return;
      setAttribution(style.attribution);
      // A full reload (not a diff), so our route layers are re-added on style.load.
      map.setStyle(style.style, { diff: false });
    });

    // Whatever the screen already wants shown.
    const start = initial.current;
    if (start.track) controller.setTrack(toLine(start.track));
    if (start.walked !== null) controller.setWalked(start.walked);
    if (start.route) {
      const line = toLine(start.route);
      const bounds = lineBounds(line);
      if (bounds && live.current.fit) fitLineOn(map, line, { padding: live.current.padding });
      controller.setRoute(line, { animate: live.current.animateRoute });
      hadRoute.current = true;
    }

    return () => {
      stopWatching();
      failover.dispose();
      controller.dispose();
      controllerRef.current = null;
      mapRef.current = null;
      map.remove();
    };
    // Mount once: later prop changes reach the map through `live` and the effects below.
  }, []);

  // -- keep the map in step with the props -----------------------------------
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) return; // the mount effect handled the initial route
    const map = mapRef.current;
    const controller = controllerRef.current;
    if (!map || !controller) return;
    if (!route) {
      controller.setRoute(null);
      hadRoute.current = false;
      return;
    }
    const line = toLine(route);
    if (live.current.fit) {
      const bounds = lineBounds(line);
      const options = { padding: live.current.padding, reducedMotion: isReduced() };
      if (bounds && hadRoute.current) flyToLoopOn(map, bounds, options);
      else fitLineOn(map, line, options);
    }
    controller.setRoute(line, { animate: live.current.animateRoute });
    hadRoute.current = true;
  }, [route]);

  useEffect(() => {
    if (firstRender.current) return;
    controllerRef.current?.setWalked(walked);
  }, [walked]);

  useEffect(() => {
    if (firstRender.current) return;
    controllerRef.current?.setTrack(track ? toLine(track) : null);
  }, [track]);

  useEffect(() => {
    firstRender.current = false;
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      get map() {
        return mapRef.current;
      },
      setRoute(next, options) {
        controllerRef.current?.setRoute(next ? toLine(next) : null, options);
        hadRoute.current = next !== null;
      },
      replayDraw() {
        controllerRef.current?.replay();
      },
      flyToLoop(bounds, options) {
        const map = mapRef.current;
        if (!map) return;
        const target = bounds ?? routeBounds(controllerRef.current);
        if (target) flyToLoopOn(map, target, { reducedMotion: isReduced(), ...options });
      },
      fitLine(line, options) {
        if (mapRef.current) fitLineOn(mapRef.current, line, options);
      },
      setWalked(fraction) {
        controllerRef.current?.setWalked(fraction);
      },
      setTrack(next) {
        controllerRef.current?.setTrack(next ? toLine(next) : null);
      },
    }),
    [],
  );

  return (
    <div
      className={['relative overflow-hidden bg-map-land', className].filter(Boolean).join(' ')}
      data-testid="walk-map"
      data-basemap={status}
      data-theme-resolved={theme}
      data-route-state={routeState}
      data-map-loaded={loaded ? 'true' : 'false'}
    >
      {/* Inline style: maplibre-gl.css (unlayered) outranks Tailwind's layered utilities and
          would make this position: relative with no height, so the canvas would be clipped. */}
      <div
        ref={container}
        style={{ position: 'absolute', inset: 0 }}
        role="region"
        aria-label={ariaLabel}
      />
      <Credits attribution={attribution} extra={extraAttribution} />
    </div>
  );
}

function routeBounds(controller: RouteController | null): Bounds | null {
  return controller ? controller.bounds : null;
}

let pmtilesRegistered: Promise<void> | null = null;

/** Registers the `pmtiles://` protocol, loading the library only when a fallback needs it. */
function registerPmtilesProtocol(): Promise<void> {
  pmtilesRegistered ??= import('pmtiles').then(({ Protocol }) => {
    const protocol = new Protocol();
    addProtocol('pmtiles', protocol.tile);
  });
  return pmtilesRegistered;
}

const LINKS: Record<string, string> = {
  OpenStreetMap: 'https://www.openstreetmap.org/copyright',
  OpenFreeMap: 'https://openfreemap.org',
  OpenMapTiles: 'https://openmaptiles.org',
  Protomaps: 'https://protomaps.com',
};

/**
 * The credit line (DESIGN.md §7): always visible, `caption` size, never behind
 * a button. Each source name links to its page; the text stays exactly the
 * style's attribution string.
 */
function Credits({ attribution, extra }: { attribution: string; extra?: string }) {
  const parts = attribution.split(/(OpenStreetMap|OpenFreeMap|OpenMapTiles|Protomaps)/);
  return (
    <p
      data-testid="map-credits"
      className="pointer-events-none absolute right-0 bottom-0 left-0 m-0 flex flex-wrap justify-end gap-x-space-2 px-space-2 py-[2px] text-right font-body text-caption font-semibold text-text-muted"
    >
      <span className="pointer-events-auto rounded-sm bg-bg/80 px-space-1">
        {parts.map((part, i) => {
          const href = LINKS[part];
          return href ? (
            <a
              key={i}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2"
            >
              {part}
            </a>
          ) : (
            <span key={i}>{part}</span>
          );
        })}
        {extra ? <span> · {extra}</span> : null}
      </span>
    </p>
  );
}
