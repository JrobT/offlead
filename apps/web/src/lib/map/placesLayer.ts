// The "My places" layer: the walker's private pins as one symbol layer from a GeoJSON source held
// in memory (no tiles, no requests), under the route like the dog pins. A PlacesController owns
// the layer and puts it back when the style is swapped (theme change, basemap fallback), like the
// PinsController, because MapLibre drops custom sources, layers and images with the old style.
//
// It also reads the map's two gestures for places: a tap on a pin (edit it) and a press and hold
// on the map (drop a new one there). A press that moves, a pinch or a drag is not a press and
// hold. The controller only reports them; the screen decides what to open.
import type { Place } from '@offlead/core';
import type { GeoJSONSource, Map as MapLibreMap, MapMouseEvent, MapTouchEvent } from 'maplibre-gl';
import {
  drawPlacePin,
  PLACE_IMAGE_ID,
  PLACE_PIN_PIXEL_RATIO,
  type PlaceTokens,
} from './placeImage';
import { LAYER_IDS as ROUTE_LAYER_IDS } from './routeLayer';

export const PLACE_LAYER_IDS = {
  source: 'offlead-places',
  symbols: 'offlead-places-symbols',
} as const;

/** How long a press must hold still before it drops a place (ms). */
export const LONG_PRESS_MS = 600;
/** How far a press may wander and still count as holding still (px). */
export const LONG_PRESS_SLOP_PX = 10;
/** A tap within this many px of a pin is a tap on it (a finger is wider than a 32 px pin). */
export const PLACE_TAP_RADIUS_PX = 24;

export interface PlacesControllerOptions {
  tokens: () => PlaceTokens;
  /** The walker tapped a place. */
  onPress: (id: string) => void;
  /** The walker pressed and held on the map, away from a place or on one. */
  onLongPress: (at: { lat: number; lng: number }) => void;
  /**
   * How many place pins are drawn in view, whenever the map settles, and where the first one is
   * on the map's own pixels (e2e and the dev page).
   */
  onRendered?: (count: number, firstAt?: { x: number; y: number }) => void;
}

type PressEvent = MapMouseEvent | MapTouchEvent;

/** The features GeoJSON for the places (an empty list is a valid, empty collection). */
export function placesData(places: readonly Place[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: places.map((place) => ({
      type: 'Feature',
      id: place.id,
      properties: { id: place.id, label: place.label },
      geometry: { type: 'Point', coordinates: [place.lng, place.lat] },
    })),
  };
}

export class PlacesController {
  private disposed = false;
  private places: readonly Place[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pressAt: { x: number; y: number } | undefined;
  private lastLongPress = 0;

  constructor(
    private readonly map: MapLibreMap,
    private readonly options: PlacesControllerOptions,
  ) {
    map.on('style.load', this.onStyleLoad);
    map.on('idle', this.onIdle);
    map.on('click', this.onClick);
    map.on('mousedown', this.onPressStart);
    map.on('touchstart', this.onPressStart);
    map.on('mousemove', this.onPressMove);
    map.on('touchmove', this.onPressMove);
    map.on('mouseup', this.cancelPress);
    map.on('touchend', this.cancelPress);
    map.on('touchcancel', this.cancelPress);
    map.on('dragstart', this.cancelPress);
    map.on('zoomstart', this.cancelPress);
    map.on('contextmenu', this.onContextMenu);
    // The style is usually loaded already. MapLibre throws "Style is not done loading" when it
    // isn't, and `style.load` then installs the layer.
    try {
      this.install();
    } catch {
      // wait for style.load
    }
  }

  private onStyleLoad = () => this.install();

  private onIdle = () => {
    if (this.disposed || !this.options.onRendered) return;
    const drawn = this.map.getLayer(PLACE_LAYER_IDS.symbols)
      ? this.map.queryRenderedFeatures({ layers: [PLACE_LAYER_IDS.symbols] })
      : [];
    const geometry = drawn[0]?.geometry;
    const first =
      geometry?.type === 'Point'
        ? this.map.project(geometry.coordinates as [number, number])
        : null;
    this.options.onRendered(drawn.length, first ? { x: first.x, y: first.y } : undefined);
  };

  /** Adds the image, the source and the layer (again, after a style swap). */
  install(): void {
    if (this.disposed) return;
    const map = this.map;
    // A new theme's colours replace the old pin.
    if (map.hasImage(PLACE_IMAGE_ID)) map.removeImage(PLACE_IMAGE_ID);
    const bitmap = drawPlacePin(this.options.tokens());
    if (bitmap) map.addImage(PLACE_IMAGE_ID, bitmap, { pixelRatio: PLACE_PIN_PIXEL_RATIO });
    if (!map.getSource(PLACE_LAYER_IDS.source)) {
      map.addSource(PLACE_LAYER_IDS.source, { type: 'geojson', data: placesData(this.places) });
    }
    if (!map.getLayer(PLACE_LAYER_IDS.symbols)) {
      // Under the route, so a place never hides the loop it sits on.
      const below = [ROUTE_LAYER_IDS.trackLine, ROUTE_LAYER_IDS.routeCasing].find((id) =>
        map.getLayer(id),
      );
      map.addLayer(
        {
          id: PLACE_LAYER_IDS.symbols,
          type: 'symbol',
          source: PLACE_LAYER_IDS.source,
          layout: {
            'icon-image': PLACE_IMAGE_ID,
            'icon-size': 1,
            'icon-anchor': 'center',
            // The walker put it there: never hide it for a crowded spot.
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
          },
        },
        below,
      );
    }
  }

  /** Draws these places. Safe to call before the style has loaded: the next install has them. */
  setPlaces(places: readonly Place[]): void {
    this.places = places;
    if (this.disposed) return;
    try {
      const source = this.map.getSource(PLACE_LAYER_IDS.source) as GeoJSONSource | undefined;
      source?.setData(placesData(places));
    } catch {
      // The style is loading; install() adds the source with these places.
    }
  }

  // -- gestures ---------------------------------------------------------------------------

  private placeAt(point: { x: number; y: number }): string | undefined {
    if (!this.map.getLayer(PLACE_LAYER_IDS.symbols)) return undefined;
    const r = PLACE_TAP_RADIUS_PX;
    const found = this.map.queryRenderedFeatures(
      [
        [point.x - r, point.y - r],
        [point.x + r, point.y + r],
      ],
      { layers: [PLACE_LAYER_IDS.symbols] },
    );
    const id = found[0]?.properties?.id;
    return typeof id === 'string' ? id : undefined;
  }

  private onClick = (event: MapMouseEvent) => {
    // The click that ends a press and hold is not a tap.
    if (Date.now() - this.lastLongPress < 800) return;
    const id = this.placeAt(event.point);
    if (id) this.options.onPress(id);
  };

  private onPressStart = (event: PressEvent) => {
    this.cancelPress();
    const touches = (event.originalEvent as TouchEvent | undefined)?.touches;
    // A second finger is a pinch, not a hold. A right or middle button is not a press.
    if (touches && touches.length > 1) return;
    const button = (event.originalEvent as MouseEvent | undefined)?.button;
    if (!touches && typeof button === 'number' && button !== 0) return;
    const point = { x: event.point.x, y: event.point.y };
    this.pressAt = point;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.pressAt = undefined;
      // Where the finger is now: the camera may have moved since the press began (it follows
      // the walker), so the place goes under the finger, not where the map was.
      const { lat, lng } = this.map.unproject([point.x, point.y]);
      this.fire({ lat, lng });
    }, LONG_PRESS_MS);
  };

  private onPressMove = (event: PressEvent) => {
    if (!this.pressAt) return;
    const touches = (event.originalEvent as TouchEvent | undefined)?.touches;
    if (touches && touches.length > 1) return this.cancelPress();
    const dx = event.point.x - this.pressAt.x;
    const dy = event.point.y - this.pressAt.y;
    if (Math.hypot(dx, dy) > LONG_PRESS_SLOP_PX) this.cancelPress();
  };

  private cancelPress = () => {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.pressAt = undefined;
  };

  /** A right click, or the long press some phones turn into a context menu. */
  private onContextMenu = (event: MapMouseEvent) => {
    event.originalEvent?.preventDefault?.();
    this.cancelPress();
    if (Date.now() - this.lastLongPress < 800) return;
    this.fire({ lat: event.lngLat.lat, lng: event.lngLat.lng });
  };

  private fire(at: { lat: number; lng: number }) {
    this.lastLongPress = Date.now();
    this.options.onLongPress(at);
  }

  dispose(): void {
    this.disposed = true;
    this.cancelPress();
    const map = this.map;
    map.off('style.load', this.onStyleLoad);
    map.off('idle', this.onIdle);
    map.off('click', this.onClick);
    map.off('mousedown', this.onPressStart);
    map.off('touchstart', this.onPressStart);
    map.off('mousemove', this.onPressMove);
    map.off('touchmove', this.onPressMove);
    map.off('mouseup', this.cancelPress);
    map.off('touchend', this.cancelPress);
    map.off('touchcancel', this.cancelPress);
    map.off('dragstart', this.cancelPress);
    map.off('zoomstart', this.cancelPress);
    map.off('contextmenu', this.onContextMenu);
  }
}
