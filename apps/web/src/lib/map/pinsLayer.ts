// The dog pins layer (DESIGN.md §7): water, dog bins, dog parks, dog-friendly pubs and
// cafes, vets and bag dispensers from the pins PMTiles, as one symbol layer under the route.
//
// The archive is read over HTTP range requests through the `pmtiles://`
// protocol, from the URL the app is configured with (lib/dogData/config.ts:
// a cached path, never the R2 bucket). A PinsController owns the layer and
// re-installs it when the style is swapped (theme change, basemap fallback),
// like the RouteController, because MapLibre drops custom sources, layers and
// images with the old style. Pins are drawn again in the new theme's colours.
//
// Plain bins are not in the layer's filter (they are noise: the archive has
// about nine times as many as dog bins), and pins start at z13, where a loop
// fills the screen, so a zoomed-out map stays quiet (DESIGN.md §1).
import type { ExpressionSpecification, Map as MapLibreMap } from 'maplibre-gl';
import { LAYER_IDS as ROUTE_LAYER_IDS } from './routeLayer';
import {
  drawPin,
  pinImageId,
  PIN_PIXEL_RATIO,
  SHOWN_PIN_TYPES,
  type ShownPinType,
} from './pinImages';
import type { PinTokens } from './tokens';

export const PIN_LAYER_IDS = {
  source: 'offlead-pins',
  symbols: 'offlead-pins-symbols',
} as const;

/** The pins archive's layer name (pipeline/build.ts). */
export const PINS_SOURCE_LAYER = 'pins';
/** Below this zoom no pins are drawn. */
export const PINS_MIN_ZOOM = 13;

/** Which pin wins a crowded spot: lower first. A dog park beats a bin. */
const PRIORITY: Record<ShownPinType, number> = {
  dog_park: 0,
  water: 1,
  dog_pub: 2,
  dog_cafe: 3,
  vet: 4,
  dog_bin: 5,
  bag_dispenser: 6,
};

export type PinsState = 'idle' | 'loading' | 'ready' | 'failed';

export interface PinsControllerOptions {
  /** The pins archive (absolute URL). */
  url: string;
  tokens: () => PinTokens;
  /** Called when the state changes or the count of drawn pins does (dev page, e2e). */
  onState?: (state: PinsState, rendered: number) => void;
}

export function pinsFilter(): ExpressionSpecification {
  return ['in', ['get', 'type'], ['literal', SHOWN_PIN_TYPES]];
}

export class PinsController {
  private disposed = false;
  private state: PinsState = 'idle';
  private rendered = 0;

  constructor(
    private readonly map: MapLibreMap,
    private readonly options: PinsControllerOptions,
  ) {
    map.on('style.load', this.onStyleLoad);
    map.on('idle', this.onIdle);
    map.on('error', this.onError);
    // The style is usually loaded already (the pmtiles reader loads asynchronously). MapLibre
    // throws "Style is not done loading" when it isn't, and `style.load` then installs the layer.
    try {
      this.install();
    } catch {
      // wait for style.load
    }
  }

  private onStyleLoad = () => this.install();

  private onIdle = () => {
    if (this.disposed || !this.map.getLayer(PIN_LAYER_IDS.symbols)) return;
    // Only pins drawn in view, so a screen with none in view reads 0.
    const rendered = this.map.queryRenderedFeatures({ layers: [PIN_LAYER_IDS.symbols] }).length;
    this.set('ready', rendered);
  };

  private onError = (event: unknown) => {
    const e = event as { sourceId?: string };
    if (e.sourceId === PIN_LAYER_IDS.source) this.set('failed', 0);
  };

  private set(state: PinsState, rendered: number) {
    if (state === this.state && rendered === this.rendered) return;
    this.state = state;
    this.rendered = rendered;
    this.options.onState?.(state, rendered);
  }

  /** Adds the source, the images and the layer (again, after a style swap). */
  install(): void {
    if (this.disposed) return;
    const map = this.map;
    const tokens = this.options.tokens();
    for (const type of SHOWN_PIN_TYPES) {
      const id = pinImageId(type);
      // A new theme's colours replace the old pins.
      if (map.hasImage(id)) map.removeImage(id);
      const bitmap = drawPin(type, tokens);
      if (bitmap) map.addImage(id, bitmap, { pixelRatio: PIN_PIXEL_RATIO });
    }
    if (!map.getSource(PIN_LAYER_IDS.source)) {
      map.addSource(PIN_LAYER_IDS.source, { type: 'vector', url: `pmtiles://${this.options.url}` });
    }
    if (!map.getLayer(PIN_LAYER_IDS.symbols)) {
      // Under the route, so a pin never hides the loop it sits on.
      const below = [ROUTE_LAYER_IDS.trackLine, ROUTE_LAYER_IDS.routeCasing].find((id) =>
        map.getLayer(id),
      );
      map.addLayer(
        {
          id: PIN_LAYER_IDS.symbols,
          type: 'symbol',
          source: PIN_LAYER_IDS.source,
          'source-layer': PINS_SOURCE_LAYER,
          minzoom: PINS_MIN_ZOOM,
          filter: pinsFilter(),
          layout: {
            'icon-image': ['concat', 'offlead-pin-', ['get', 'type']],
            'icon-size': 1,
            'icon-padding': 2,
            'icon-anchor': 'center',
            'symbol-sort-key': sortKey(),
          },
        },
        below,
      );
    }
    this.set('loading', 0);
  }

  dispose(): void {
    this.disposed = true;
    this.map.off('style.load', this.onStyleLoad);
    this.map.off('idle', this.onIdle);
    this.map.off('error', this.onError);
  }
}

/** `match` on the pin type, one arm per type (dog parks first). */
function sortKey(): ExpressionSpecification {
  const arms = SHOWN_PIN_TYPES.flatMap((type) => [type, PRIORITY[type]]);
  return ['match', ['get', 'type'], ...arms, 9] as unknown as ExpressionSpecification;
}
