// Basemap styles and the fallback when OpenFreeMap is down.
//
// The primary basemap is our fork of OpenFreeMap's Positron (style-light.json /
// style-dark.json). The fallback is a setting (`MapFallback`):
//
//   - `pmtilesUrl`: a Protomaps PMTiles archive (SPEC §12: an extract on R2).
//     We reuse our own style with its vector source repointed at
//     `pmtiles://<url>`, so the archive must use the OpenMapTiles schema (the
//     one planetiler writes by default); or
//   - `styleUrl`: any MapLibre style URL, if the archive uses another schema.
//     `{theme}` in the URL becomes `light` or `dark`.
//
// BasemapFailover decides when the primary basemap has failed; WalkMap then
// swaps to the fallback, once.
import type { StyleSpecification } from 'maplibre-gl';
import styleDark from './style-dark.json';
import styleLight from './style-light.json';
import type { ResolvedTheme } from './tokens';

export const PRIMARY_SOURCE_ID = 'openmaptiles';
export const PRIMARY_ATTRIBUTION = '© OpenStreetMap contributors · OpenFreeMap · OpenMapTiles';
export const FALLBACK_ATTRIBUTION = '© OpenStreetMap contributors · Protomaps';

export type BasemapStatus = 'loading' | 'primary' | 'fallback' | 'failed';

export interface MapFallback {
  pmtilesUrl?: string;
  styleUrl?: string;
}

export interface BasemapStyle {
  /** What to hand `map.setStyle`: our JSON, or a URL for `styleUrl` fallbacks. */
  style: StyleSpecification | string;
  /** The credit line the map always shows. */
  attribution: string;
}

export function primaryStyle(theme: ResolvedTheme): BasemapStyle {
  const style = (theme === 'dark' ? styleDark : styleLight) as unknown as StyleSpecification;
  return { style, attribution: attributionOf(style) ?? PRIMARY_ATTRIBUTION };
}

export function attributionOf(style: StyleSpecification): string | undefined {
  const value = (style.metadata as Record<string, unknown> | undefined)?.['offlead:attribution'];
  return typeof value === 'string' ? value : undefined;
}

/** The fallback style for a theme, or null when no fallback is configured. */
export function fallbackStyle(
  theme: ResolvedTheme,
  fallback: MapFallback | null | undefined,
): BasemapStyle | null {
  if (!fallback) return null;
  if (fallback.pmtilesUrl) {
    const base = primaryStyle(theme).style as StyleSpecification;
    return {
      style: {
        ...base,
        sources: {
          ...base.sources,
          [PRIMARY_SOURCE_ID]: {
            type: 'vector',
            url: `pmtiles://${fallback.pmtilesUrl}`,
            attribution: FALLBACK_ATTRIBUTION,
          },
        },
      },
      attribution: FALLBACK_ATTRIBUTION,
    };
  }
  if (fallback.styleUrl) {
    return {
      style: fallback.styleUrl.replaceAll('{theme}', theme),
      attribution: FALLBACK_ATTRIBUTION,
    };
  }
  return null;
}

// -- Failure detection --------------------------------------------------------

/** The part of a MapLibre `error` event we look at. */
export interface MapErrorLike {
  sourceId?: string;
  /** Present for a failed tile; absent when the source itself (its TileJSON) failed. */
  tile?: unknown;
  error?: { status?: number; message?: string } | null;
}

export interface FailoverOptions {
  onFail: (reason: string) => void;
  /** Network failures in a row (without one tile arriving) that count as an outage. */
  errorThreshold?: number;
  /** No tile at all by then counts as an outage. */
  timeoutMs?: number;
  isOnline?: () => boolean;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export const FAILOVER_ERROR_THRESHOLD = 3;
export const FAILOVER_TIMEOUT_MS = 10_000;

/**
 * Watches the primary basemap and calls `onFail` once if it is down: a run of
 * network errors with no tile arriving, or no tile at all within the timeout.
 * A 404 is not an outage (empty tiles can be 404), and nothing counts while the
 * device is offline, because the fallback would be just as unreachable.
 */
export class BasemapFailover {
  private consecutiveErrors = 0;
  private done = false;
  private timer: unknown = null;
  private readonly threshold: number;
  private readonly timeoutMs: number;
  private readonly isOnline: () => boolean;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(private readonly options: FailoverOptions) {
    this.threshold = options.errorThreshold ?? FAILOVER_ERROR_THRESHOLD;
    this.timeoutMs = options.timeoutMs ?? FAILOVER_TIMEOUT_MS;
    this.isOnline = options.isOnline ?? (() => navigator.onLine !== false);
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as number));
  }

  /** Starts the "no tile by then" timer. */
  start(): void {
    this.stopTimer();
    if (this.done) return;
    this.timer = this.setTimer(
      () => this.fail(`no tile within ${this.timeoutMs} ms`),
      this.timeoutMs,
    );
  }

  /** A tile of the primary source arrived: the basemap is alive. */
  recordSuccess(): void {
    this.consecutiveErrors = 0;
    this.stopTimer();
  }

  /** Feed every MapLibre `error` event here. */
  recordError(event: MapErrorLike): void {
    if (this.done || !isBasemapOutage(event)) return;
    // A failed TileJSON takes the whole source down at once; a failed tile is one of many.
    this.consecutiveErrors += event.tile ? 1 : this.threshold;
    if (this.consecutiveErrors >= this.threshold) {
      this.fail(`basemap errors in a row: ${event.error?.message ?? 'unknown'}`);
    }
  }

  /** True once it has called `onFail`. */
  get failed(): boolean {
    return this.done;
  }

  dispose(): void {
    this.done = true;
    this.stopTimer();
  }

  private fail(reason: string): void {
    if (this.done) return;
    this.stopTimer();
    if (!this.isOnline()) {
      // Offline: neither basemap can load. Start counting afresh when we're back.
      this.consecutiveErrors = 0;
      return;
    }
    this.done = true;
    this.options.onFail(reason);
  }

  private stopTimer(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }
}

/** Whether a MapLibre `error` event is about the primary basemap being unreachable. */
export function isBasemapOutage(event: MapErrorLike): boolean {
  if (event.sourceId !== PRIMARY_SOURCE_ID) return false;
  const status = event.error?.status;
  if (status === undefined) return true; // "Failed to fetch": DNS, TLS, offline, aborted by the network
  if (status === 404 || status === 204) return false;
  return status === 0 || status >= 400;
}
