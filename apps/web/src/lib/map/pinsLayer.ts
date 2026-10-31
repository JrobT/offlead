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
import { mapMs } from './motion';
import type { PinTokens } from './tokens';
import { dur } from '../../ui/motion/tokens';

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

/** The pins fade in over this once their first tiles have loaded (DESIGN.md §5, M5: dur-base). */
export const PINS_FADE_MS = dur.base;

export interface PinsControllerOptions {
  /** The pins archive (absolute URL). */
  url: string;
  tokens: () => PinTokens;
  /** Reduced motion: the fade is dur-reduced (150 ms), opacity only, like every other fade. */
  reducedMotion?: () => boolean;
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

  /** The layer is at full opacity (its first tiles are in); false again after a style swap. */
  private shown = false;

  constructor(
    private readonly map: MapLibreMap,
    private readonly options: PinsControllerOptions,
  ) {
    map.on('style.load', this.onStyleLoad);
    map.on('sourcedata', this.onSourceData);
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

  /** The pins' tiles for the view are in: fade the layer up (M5). */
  private onSourceData = (event: unknown) => {
    const e = event as { sourceId?: string; isSourceLoaded?: boolean };
    if (e.sourceId === PIN_LAYER_IDS.source && e.isSourceLoaded) this.show();
  };

  /**
   * Fades the pins in: the layer is added at `icon-opacity` 0 and goes to 1 on its own paint
   * transition, once, when its first tiles are in. MapLibre runs it on the GPU with the frame it
   * is drawing anyway, so a panning map loses nothing. Tiles that arrive later (a pan, a zoom)
   * bring their pins in on MapLibre's own symbol fade (`fadeDuration`, WalkMap).
   */
  private show(): boolean {
    if (this.disposed || this.shown || !this.map.getLayer(PIN_LAYER_IDS.symbols)) return false;
    this.shown = true;
    this.map.setPaintProperty(PIN_LAYER_IDS.symbols, 'icon-opacity', 1);
    return true;
  }

  private onIdle = () => {
    if (this.disposed || !this.map.getLayer(PIN_LAYER_IDS.symbols)) return;
    // Everything is drawn but no `sourcedata` said so first: show now. The fade makes the map
    // busy again, and the next `idle` (after it) reports the pins ready, so "ready" means "shown".
    if (this.show()) return;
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
          // Hidden until the first tiles are in, then faded up (show()).
          paint: {
            'icon-opacity': 0,
            'icon-opacity-transition': { duration: this.fadeMs(), delay: 0 },
          },
        },
        below,
      );
      this.shown = false;
    }
    this.set('loading', 0);
  }

  private fadeMs(): number {
    return mapMs(this.options.reducedMotion?.() ? dur.reduced : PINS_FADE_MS);
  }

  dispose(): void {
    this.disposed = true;
    this.map.off('style.load', this.onStyleLoad);
    this.map.off('sourcedata', this.onSourceData);
    this.map.off('idle', this.onIdle);
    this.map.off('error', this.onError);
  }
}

/** `match` on the pin type, one arm per type (dog parks first). */
function sortKey(): ExpressionSpecification {
  const arms = SHOWN_PIN_TYPES.flatMap((type) => [type, PRIORITY[type]]);
  return ['match', ['get', 'type'], ...arms, 9] as unknown as ExpressionSpecification;
}
