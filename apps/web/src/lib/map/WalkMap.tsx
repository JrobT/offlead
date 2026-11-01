// <WalkMap>: the app's map. Import it from './index' (lazy, its own chunk);
// this file pulls in MapLibre and must never be imported statically.
import { addProtocol, Map as MapLibreMap, setWorkerUrl, type AddProtocolAction } from 'maplibre-gl';
// MapLibre 6 is an ES module whose worker is a separate file. Bundled, the
// worker is no longer next to the library, so hand MapLibre its URL explicitly.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import './walkmap.css';
import { useReducedMotionConfig } from 'motion/react';
import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from 'react';
import {
  allowedHosts,
  BasemapFailover,
  fallbackStyle,
  isRequestAllowed,
  primaryStyle,
  PRIMARY_SOURCE_ID,
  statusAfterTile,
  type BasemapStatus,
  type MapFallback,
} from './basemap';
import { DropPlaceControl } from './DropPlaceControl';
import { MapZoom } from './MapZoom';
import {
  DEFAULT_PADDING,
  fitBoundsTo,
  fitLine as fitLineOn,
  flyToLoop as flyToLoopOn,
  framePadding,
  registerRouteController,
  type CameraOptions,
} from './helpers';
import { lineBounds, toLine, type Bounds, type LineInput } from './lines';
import type { Line, Place, Position } from '@offlead/core';
import { easingFrom, mapMs, prefersReducedMotion, resolveReducedMotion } from './motion';
import { springTiming } from '../../ui/motion/pop';
import { PinsController, type PinsState } from './pinsLayer';
import { readPlaceTokens } from './placeImage';
import { PlacesController } from './placesLayer';
import type { ConnectorMotionState } from './connectorMotion';
import { RouteController, type SetRouteOptions } from './routeLayer';
import {
  readPinTokens,
  readRouteTokens,
  resolveTheme,
  watchTheme,
  type ResolvedTheme,
} from './tokens';
import { CACHE_PROTOCOL, loadCached, tileCacheEnabled, toCacheUrl } from './tileCache';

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
  /** 0–1: the walked part in full colour over the remaining loop (thin and pale); null hides it. */
  setWalked(fraction: number | null): void;
  /** The walker's position dot (12 px `route`, 2.5 px casing), or null to remove it. */
  setPosition(position: Position | null): void;
  /** The recorded track (history), drawn in `primary`. */
  setTrack(track: LineInput | null): void;
  /** The dashed walker-to-loop connector, or null to remove it. */
  setConnector(line: LineInput | null): void;
  /** One zoom level in or out, for the on-screen zoom buttons (no-ops before the map exists). */
  zoomIn(options?: { duration: number }): void;
  zoomOut(options?: { duration: number }): void;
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
  /**
   * 0–1: the walked part of the loop. While it is set the remaining loop is `route` at
   * 45 % and 3 px, and the walked part is full `route` at 5 px (DESIGN.md §1).
   */
  walked?: number | null;
  /** The walker's position: a 12 px `route` dot with a 2.5 px `route-casing`. */
  position?: Position | null;
  /** A recorded track, for history screens. */
  track?: LineInput | null;
  /**
   * A faint dashed line from the walker to where the route starts (the loops map, when a loop
   * starts some way off: decision 67). Framed with the route, so both are in view.
   */
  connector?: LineInput | null;
  /**
   * The connector is the bin line (walking screen): it draws from the walker towards the bin when
   * it appears and fades out when it goes (M8). Off for the loops screen's connector.
   */
  drawConnector?: boolean;
  /** Where to look until there is a route. */
  initialView?: { center: [number, number]; zoom: number };
  /**
   * Space to keep clear when framing (a bottom sheet, say). The map adds the height of its own
   * credit line to the bottom, and frames again when the padding (or that height) changes, so a
   * sheet that snaps or resizes doesn't leave the route behind it.
   */
  padding?: CameraOptions['padding'];
  /** Basemap to switch to, once, if OpenFreeMap fails to load. */
  fallback?: MapFallback | null;
  /**
   * Keeps the last frame readable, so headless screenshots and pixel checks see the map.
   * Off in the app (it costs a little GPU time); the dev page turns it on with ?capture=1.
   */
  preserveDrawingBuffer?: boolean;
  /** Extra hosts the map may request from, besides OpenFreeMap and the fallback's. */
  allowedHosts?: string[];
  /** Overrides `prefers-reduced-motion` and the app's MotionConfig (tests and the dev page). */
  reducedMotion?: boolean;
  /** Extra credit line, e.g. "Contains OS data © Crown copyright and database right" in GB. */
  extraAttribution?: string;
  /**
   * The dog pins archive (water, dog bins, dog parks, dog pubs), as an absolute URL to a
   * PMTiles file on a cached path, never the R2 bucket (see lib/dogData/config.ts). Null or
   * absent: no pins, and no requests.
   */
  pinsUrl?: string | null;
  /**
   * The walker's own places ("My places": private pins from the phone's database). Absent: no
   * places layer and no press-and-hold gesture on this map. `onPlacePress` gets a tapped
   * place's id; `onPlaceLongPress` the spot the walker pressed and held.
   */
  places?: readonly Place[];
  onPlacePress?: (id: string) => void;
  onPlaceLongPress?: (at: { lat: number; lng: number }) => void;
  onBasemapStatus?: (status: BasemapStatus) => void;
  'aria-label'?: string;
  /**
   * What is drawn, in words ("The loop is 2.9 km, 84% green"), for screen readers: the name says
   * what the map is, this says what is on it. Read when the map is focused. (T26, M10)
   */
  description?: string;
  /** Zoom in and out buttons, on wide screens (a pinch has no single-pointer alternative). */
  zoomControls?: boolean;
  /**
   * Pixels of the map's bottom edge that a sheet covers. While the canvas has keyboard focus
   * a ring is drawn round the part that is still visible, so the focus indicator is never
   * hidden under the sheet (M10, WCAG 2.4.11).
   */
  coveredBottom?: number;
  /** Whether the user has Offlead unlocked (SPEC decision 75). When false, the pins layer is not created. */
  unlocked?: boolean;
}

export default function WalkMap({
  ref,
  className,
  route = null,
  animateRoute = true,
  fit = true,
  walked = null,
  position = null,
  track = null,
  connector = null,
  drawConnector = false,
  initialView = DEFAULT_VIEW,
  padding = DEFAULT_PADDING,
  fallback = null,
  preserveDrawingBuffer = false,
  reducedMotion,
  allowedHosts: extraHosts,
  extraAttribution,
  pinsUrl = null,
  places,
  onPlacePress,
  onPlaceLongPress,
  onBasemapStatus,
  'aria-label': ariaLabel = 'Map',
  description,
  zoomControls = false,
  coveredBottom = 0,
  unlocked = true,
}: WalkMapProps) {
  const [canvasFocused, setCanvasFocused] = useState(false);
  const descriptionId = useId();
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const controllerRef = useRef<RouteController | null>(null);
  const [status, setStatus] = useState<BasemapStatus>('loading');
  const [theme, setTheme] = useState<ResolvedTheme>(() => resolveTheme());
  const [attribution, setAttribution] = useState(() => primaryStyle(resolveTheme()).attribution);
  const [routeState, setRouteState] = useState<'idle' | 'drawing' | 'drawn'>('idle');
  const [connectorMotion, setConnectorMotion] = useState<ConnectorMotionState>('settled');
  const [loaded, setLoaded] = useState(false);
  const [pins, setPins] = useState<{ state: PinsState; rendered: number }>({
    state: 'idle',
    rendered: 0,
  });
  // The credit line sits over the map's bottom edge; framing keeps clear of it (0 when hidden).
  const creditsRef = useRef<HTMLParagraphElement>(null);
  const [creditsHeight, setCreditsHeight] = useState(0);
  const paddingKey = JSON.stringify(
    framePadding(padding, { extraBottom: creditsHeight, width: 0, height: 0 }),
  );

  // The latest props, read by effects that must not re-run when they change.
  const motionConfigReduced = useReducedMotionConfig();
  const live = useRef({
    fallback,
    reducedMotion,
    motionConfigReduced,
    padding,
    paddingKey,
    creditsHeight,
    fit,
    animateRoute,
    onBasemapStatus,
    extraHosts,
    pinsUrl,
    connector,
    drawConnector,
    places,
    onPlacePress,
    onPlaceLongPress,
  });
  useEffect(() => {
    live.current = {
      fallback,
      reducedMotion,
      motionConfigReduced,
      padding,
      paddingKey,
      creditsHeight,
      fit,
      animateRoute,
      onBasemapStatus,
      extraHosts,
      pinsUrl,
      connector,
      drawConnector,
      places,
      onPlacePress,
      onPlaceLongPress,
    };
  });
  // The padding the camera was last framed with, so a change of it frames again (once).
  const framedWith = useRef('');
  const statusRef = useRef<BasemapStatus>('loading');
  const themeRef = useRef(theme);
  const hadRoute = useRef(false);
  const firstRender = useRef(true);
  const initial = useRef({
    initialView,
    route,
    walked,
    position,
    track,
    capture: preserveDrawingBuffer,
    ariaLabel,
  });

  // The prop wins, then the app's MotionConfig (`reducedMotion="user"` follows the system), then the system.
  const isReduced = () =>
    resolveReducedMotion(
      live.current.reducedMotion,
      live.current.motionConfigReduced,
      prefersReducedMotion(),
    );

  /** The bounds to frame for `line`: the line and, when there is one, the connector to it. */
  function frameBounds(line: Line): Bounds | null {
    const extra = live.current.connector ? toLine(live.current.connector) : [];
    return lineBounds(extra.length >= 2 ? [...line, ...extra] : line);
  }

  /** What to frame with: the screen's padding and the credit line, squeezed to fit the map. */
  function framing(custom?: CameraOptions['padding']) {
    const box = container.current;
    return framePadding(custom ?? live.current.padding, {
      extraBottom: live.current.creditsHeight,
      width: box?.clientWidth ?? 0,
      height: box?.clientHeight ?? 0,
    });
  }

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

    // Android app: OpenFreeMap goes through the offline tile cache (tileCache.ts).
    const viaCache = tileCacheEnabled();
    if (viaCache) registerTileCacheProtocol();

    const map = new MapLibreMap({
      container: el,
      style: first.style,
      center: initial.current.initialView.center,
      zoom: initial.current.initialView.zoom,
      attributionControl: false,
      // The canvas is the map's one landmark: its name comes from MapLibre's locale.
      locale: { 'Map.Title': initial.current.ariaLabel },
      // Only OpenFreeMap, the configured fallback and any hosts the caller adds.
      transformRequest: (url) => {
        const hosts = allowedHosts(live.current.fallback, [
          ...(live.current.extraHosts ?? []),
          ...hostsOf(live.current.pinsUrl),
        ]);
        if (isRequestAllowed(url, hosts)) return { url: viaCache ? toCacheUrl(url) : url };
        console.warn(`[map] blocked a request to a host that is not allowed: ${url}`);
        return { url: 'data:,' };
      },
      // A walking map stays north-up and flat: no rotate or tilt gestures.
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      maxPitch: 0,
      renderWorldCopies: false,
      canvasContextAttributes: { antialias: true, preserveDrawingBuffer: initial.current.capture },
      // Cap the pixel ratio: it keeps panning smooth on mid-range phones.
      pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
      fadeDuration: isReduced() ? 0 : mapMs(300),
    });
    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();
    mapRef.current = map;

    const controller = new RouteController(map, {
      tokens: () => readRouteTokens(),
      reducedMotion: isReduced,
      onState: setRouteState,
      connectorMotion: () => live.current.drawConnector,
      onConnectorMotion: setConnectorMotion,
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
          if (live.current.fallback?.pmtilesUrl) {
            try {
              await registerPmtilesProtocol();
            } catch (error) {
              console.warn('[map] could not load the PMTiles reader', error);
              changeStatus('failed');
              return;
            }
          }
          if (mapRef.current !== map) return;
          changeStatus('fallback');
          setAttribution(fb.attribution);
          map.setStyle(fb.style, { diff: false });
        })();
      },
    });
    map.on('error', (e) =>
      failover.recordError(e as unknown as Parameters<typeof failover.recordError>[0]),
    );
    // The no-tile clock starts when the source first starts loading, not at creation.
    map.on('dataloading', (e) => {
      if ('sourceId' in e && e.sourceId === PRIMARY_SOURCE_ID) failover.recordLoading();
    });
    map.on('sourcedata', (e) => {
      if (e.sourceId === PRIMARY_SOURCE_ID && 'tile' in e && e.tile) {
        // A tile after a "failed" (nowhere to fall back to) means it has recovered.
        if (statusRef.current === 'failed') failover.reset();
        failover.recordSuccess();
        changeStatus(statusAfterTile(statusRef.current));
      }
    });
    // A hidden page loads no tiles, and an offline device can't: neither is an outage.
    const onVisibility = () => (document.hidden ? failover.pause() : failover.resume());
    const onOnline = () => failover.resume();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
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
    if (start.position) controller.setPosition(start.position);
    if (live.current.connector) controller.setConnector(toLine(live.current.connector));
    if (start.route) {
      const line = toLine(start.route);
      const bounds = frameBounds(line);
      if (bounds && live.current.fit) fitBoundsTo(map, bounds, { padding: framing() });
      framedWith.current = live.current.paddingKey;
      controller.setRoute(line, { animate: live.current.animateRoute });
      hadRoute.current = true;
    }

    return () => {
      // StrictMode runs this effect twice; the props effects below must skip the second
      // pass too, because this one has already applied the initial state.
      firstRender.current = true;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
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
    // The connector comes with the route it leads to: set it first, so the controller's bounds
    // (a later re-frame) include it.
    controller.setConnector(live.current.connector ? toLine(live.current.connector) : null);
    if (live.current.fit) {
      const bounds = frameBounds(line);
      const options = { padding: framing(), reducedMotion: isReduced() };
      if (bounds && hadRoute.current) flyToLoopOn(map, bounds, options);
      else if (bounds) fitBoundsTo(map, bounds, options);
      framedWith.current = live.current.paddingKey;
    }
    controller.setRoute(line, { animate: live.current.animateRoute });
    hadRoute.current = true;
  }, [route]);

  // A new padding (a sheet that snapped or resized, a credit line that wrapped) frames the same
  // route again: the camera was set for the old one and the route may now sit under the sheet.
  // The route effect above has just framed with the new padding when the route changed too.
  useEffect(() => {
    if (firstRender.current) return;
    if (framedWith.current === paddingKey) return;
    framedWith.current = paddingKey;
    const map = mapRef.current;
    const framed = routeBounds(controllerRef.current);
    if (!map || !framed || !hadRoute.current || !live.current.fit) return;
    fitBoundsTo(map, framed, { padding: framing() });
  }, [paddingKey]);

  // Watch the credit line's height (it wraps at large text sizes), to keep framing clear of it.
  useEffect(() => {
    const el = creditsRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const read = () => setCreditsHeight(el.offsetHeight);
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (firstRender.current) return;
    controllerRef.current?.setWalked(walked);
  }, [walked]);

  useEffect(() => {
    // The name is set at creation (locale); keep it current if the prop changes.
    mapRef.current?.getCanvas?.().setAttribute('aria-label', ariaLabel);
  }, [ariaLabel]);

  useEffect(() => {
    // The canvas is the map's one landmark; the description is a sibling element it points at.
    const canvas = mapRef.current?.getCanvas?.();
    if (!canvas) return;
    if (description) canvas.setAttribute('aria-describedby', descriptionId);
    else canvas.removeAttribute('aria-describedby');
  }, [description, descriptionId]);

  useEffect(() => {
    if (firstRender.current) return;
    controllerRef.current?.setPosition(position);
  }, [position]);

  useEffect(() => {
    if (firstRender.current) return;
    controllerRef.current?.setTrack(track ? toLine(track) : null);
  }, [track]);

  // A new route sets its connector itself (above); this keeps a connector that changes alone.
  const connectorKey = connector ? JSON.stringify(toLine(connector)) : '';
  useEffect(() => {
    if (firstRender.current) return;
    controllerRef.current?.setConnector(connector ? toLine(connector) : null);
    // Keyed by its points: a screen may hand over a new array with the same line every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectorKey]);

  // The dog pins: an overlay on whichever basemap is showing. The `pmtiles://` reader loads
  // (and registers) only when there is an archive to read, and only when unlocked.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !pinsUrl || !unlocked) return;
    let cancelled = false;
    let controller: PinsController | null = null;
    registerPmtilesProtocol().then(
      () => {
        if (cancelled || mapRef.current !== map) return;
        controller = new PinsController(map, {
          url: pinsUrl,
          tokens: readPinTokens,
          reducedMotion: isReduced,
          onState: (state, rendered) => setPins({ state, rendered }),
        });
      },
      (error: unknown) => {
        console.warn('[map] could not load the PMTiles reader for the pins', error);
        if (!cancelled) setPins({ state: 'failed', rendered: 0 });
      },
    );
    return () => {
      cancelled = true;
      controller?.dispose();
      setPins({ state: 'idle', rendered: 0 });
    };
  }, [pinsUrl, unlocked]);

  // My places (placesLayer.ts): the walker's private pins and the gestures that make them. Only
  // on a map whose screen passes `places`; the list reaches the layer through the second effect.
  const placesOn = places !== undefined;
  const placesLayer = useRef<PlacesController | null>(null);
  const [placesRendered, setPlacesRendered] = useState<{ count: number; at?: string }>({
    count: 0,
  });
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !placesOn) return;
    const controller = new PlacesController(map, {
      tokens: readPlaceTokens,
      onPress: (id) => live.current.onPlacePress?.(id),
      onLongPress: (at) => live.current.onPlaceLongPress?.(at),
      onRendered: (count, first) =>
        setPlacesRendered({ count, at: first && `${Math.round(first.x)},${Math.round(first.y)}` }),
      // A place just dropped lands on spring-pop (M8); under reduced motion it appears.
      reducedMotion: isReduced,
      dropTiming: () => {
        const { duration, easing } = springTiming('pop');
        return { duration, easing: easingFrom(easing) };
      },
    });
    controller.setPlaces(live.current.places ?? []);
    placesLayer.current = controller;
    return () => {
      controller.dispose();
      placesLayer.current = null;
      setPlacesRendered({ count: 0 });
    };
  }, [placesOn]);
  useEffect(() => {
    placesLayer.current?.setPlaces(places ?? []);
  }, [places]);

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
        if (target) {
          flyToLoopOn(map, target, {
            reducedMotion: isReduced(),
            ...options,
            padding: framing(options?.padding),
          });
        }
      },
      fitLine(line, options) {
        if (mapRef.current)
          fitLineOn(mapRef.current, line, { ...options, padding: framing(options?.padding) });
      },
      setWalked(fraction) {
        controllerRef.current?.setWalked(fraction);
      },
      setPosition(next) {
        controllerRef.current?.setPosition(next);
      },
      setTrack(next) {
        controllerRef.current?.setTrack(next ? toLine(next) : null);
      },
      setConnector(next) {
        controllerRef.current?.setConnector(next ? toLine(next) : null);
      },
      zoomIn(options) {
        mapRef.current?.zoomIn(options ?? (isReduced() ? { duration: 0 } : undefined));
      },
      zoomOut(options) {
        mapRef.current?.zoomOut(options ?? (isReduced() ? { duration: 0 } : undefined));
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
      data-connector-motion={connectorMotion}
      data-map-loaded={loaded ? 'true' : 'false'}
      data-pins={pins.state}
      data-pins-rendered={pins.rendered}
      data-places={places?.length}
      data-places-rendered={placesOn ? placesRendered.count : undefined}
      data-places-at={placesOn ? placesRendered.at : undefined}
      onFocus={(event) => setCanvasFocused(isKeyboardFocusOnCanvas(event.target))}
      onBlur={() => setCanvasFocused(false)}
    >
      {/* First in the page, so Tab meets the credit links before the canvas and the canvas is
          followed directly by whatever comes after the map (the sheet): no jump back (M6). */}
      <Credits ref={creditsRef} attribution={attribution} extra={extraAttribution} />
      {/* Inline style: maplibre-gl.css (unlayered) outranks Tailwind's layered utilities and
          would make this position: relative with no height, so the canvas would be clipped. */}
      <div ref={container} style={{ position: 'absolute', inset: 0 }} />
      {description && (
        <span id={descriptionId} className="sr-only" data-testid="walk-map-description">
          {description}
        </span>
      )}
      {zoomControls && (
        <MapZoom
          className="absolute top-1/2 right-space-3 z-10 hidden -translate-y-1/2 md:flex"
          onZoomIn={() => mapRef.current?.zoomIn(isReduced() ? { duration: 0 } : undefined)}
          onZoomOut={() => mapRef.current?.zoomOut(isReduced() ? { duration: 0 } : undefined)}
        />
      )}
      {/* A place without a long press (WCAG 2.1.1): move the map under a crosshair, then drop. The
          spot is the centre of what the sheet leaves visible. Left edge, opposite the zoom pair. */}
      {placesOn && onPlaceLongPress && (
        <DropPlaceControl
          className="absolute top-1/2 left-[max(var(--ol-space-3),var(--ol-inset-left))] z-10 -translate-y-1/2"
          bottomInset={coveredBottom}
          onDrop={() => {
            const map = mapRef.current;
            if (!map) return;
            const { clientWidth, clientHeight } = map.getContainer();
            const at = map.unproject([clientWidth / 2, (clientHeight - coveredBottom) / 2]);
            onPlaceLongPress({ lat: at.lat, lng: at.lng });
          }}
        />
      )}
      {canvasFocused && coveredBottom > 0 && (
        <div
          aria-hidden="true"
          data-testid="map-focus-ring"
          className="pointer-events-none absolute inset-x-0 top-0 z-[2] border-2 border-solid border-accent"
          style={{ bottom: coveredBottom }}
        />
      )}
    </div>
  );
}

/** True when the focus is on the map canvas and is a keyboard focus (what draws a ring). */
function isKeyboardFocusOnCanvas(target: EventTarget): boolean {
  if (!(target instanceof HTMLElement) || !target.classList.contains('maplibregl-canvas')) {
    return false;
  }
  try {
    return target.matches(':focus-visible');
  } catch {
    return true;
  }
}

function hostsOf(url: string | null | undefined): string[] {
  try {
    return url ? [new URL(url).host] : [];
  } catch {
    return [];
  }
}

function routeBounds(controller: RouteController | null): Bounds | null {
  return controller ? controller.bounds : null;
}

let tileCacheRegistered = false;

/** Serves `offlead-cache://` (OpenFreeMap through the offline cache), once per page. */
function registerTileCacheProtocol(): void {
  if (tileCacheRegistered) return;
  tileCacheRegistered = true;
  addProtocol(CACHE_PROTOCOL, loadCached as unknown as AddProtocolAction);
}

let pmtilesRegistered: Promise<void> | null = null;

/** Registers the `pmtiles://` protocol, loading the library only when a fallback needs it. */
function registerPmtilesProtocol(): Promise<void> {
  pmtilesRegistered ??= import('pmtiles')
    .then(({ Protocol }) => {
      const protocol = new Protocol();
      addProtocol('pmtiles', protocol.tile);
    })
    .catch((error: unknown) => {
      // Don't cache the failure: a later outage (or a retry) can try the import again.
      pmtilesRegistered = null;
      throw error;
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
function Credits({
  ref,
  attribution,
  extra,
}: {
  ref?: Ref<HTMLParagraphElement>;
  attribution: string;
  extra?: string;
}) {
  const parts = attribution.split(/(OpenStreetMap|OpenFreeMap|OpenMapTiles|Protomaps)/);
  return (
    <p
      ref={ref}
      data-testid="map-credits"
      className="pointer-events-none absolute right-0 bottom-0 left-0 z-[1] m-0 flex flex-wrap justify-end gap-x-space-2 px-space-2 py-[2px] text-right font-body text-caption font-semibold text-text-muted"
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
