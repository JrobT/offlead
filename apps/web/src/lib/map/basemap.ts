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
import { isOnline } from '../platform/network';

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
  /** ...and the run of failures must last at least this long, so one burst can't trip it. */
  minErrorSpanMs?: number;
  /** No tile at all this long after the source started loading counts as an outage. */
  timeoutMs?: number;
  isOnline?: () => boolean;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export const FAILOVER_ERROR_THRESHOLD = 3;
export const FAILOVER_MIN_ERROR_SPAN_MS = 3000;
export const FAILOVER_TIMEOUT_MS = 10_000;

/**
 * Watches the primary basemap and calls `onFail` once if it is down:
 *
 * - the source itself fails (its TileJSON): at once;
 * - tile errors in a row, with no good tile between, over at least 3 s, so a single
 *   burst of three can't trip it;
 * - no tile within 10 s of the source's first `dataloading` event (not of the map's
 *   creation: a slow page start isn't an outage). The timer is paused while the page
 *   is hidden and restarted when it is shown again or the device comes back online.
 *
 * A 404 is not an outage (empty tiles can be 404), and nothing counts while the
 * device is offline, because the fallback would be just as unreachable.
 */
export class BasemapFailover {
  private consecutiveErrors = 0;
  private runStartedAt: number | null = null;
  private done = false;
  private armed = false;
  private gotTile = false;
  private timer: unknown = null;
  private readonly threshold: number;
  private readonly minSpanMs: number;
  private readonly timeoutMs: number;
  private readonly isOnline: () => boolean;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(private readonly options: FailoverOptions) {
    this.threshold = options.errorThreshold ?? FAILOVER_ERROR_THRESHOLD;
    this.minSpanMs = options.minErrorSpanMs ?? FAILOVER_MIN_ERROR_SPAN_MS;
    this.timeoutMs = options.timeoutMs ?? FAILOVER_TIMEOUT_MS;
    this.isOnline = options.isOnline ?? isOnline;
    this.now = options.now ?? (() => Date.now());
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as number));
  }

  /** The primary source started loading (its first `dataloading` event): start the clock. */
  recordLoading(): void {
    if (this.done || this.armed || this.gotTile) return;
    this.armed = true;
    this.startTimer();
  }

  /** A tile of the primary source arrived: the basemap is alive. */
  recordSuccess(): void {
    this.gotTile = true;
    this.consecutiveErrors = 0;
    this.runStartedAt = null;
    this.stopTimer();
  }

  /** Feed every MapLibre `error` event here. */
  recordError(event: MapErrorLike): void {
    if (this.done || !isBasemapOutage(event)) return;
    const at = this.now();
    if (!event.tile) {
      // A failed TileJSON takes the whole source down, and MapLibre doesn't retry it.
      this.fail(`the basemap source failed: ${event.error?.message ?? 'unknown'}`);
      return;
    }
    if (this.consecutiveErrors === 0) this.runStartedAt = at;
    this.consecutiveErrors += 1;
    if (
      this.consecutiveErrors >= this.threshold &&
      at - (this.runStartedAt ?? at) >= this.minSpanMs
    ) {
      this.fail(
        `${this.consecutiveErrors} tile errors in a row: ${event.error?.message ?? 'unknown'}`,
      );
    }
  }

  /** The page was hidden: a background tab doesn't load tiles, so stop the clock. */
  pause(): void {
    this.stopTimer();
  }

  /** The page is visible again, or the device is back online: restart the clock. */
  resume(): void {
    if (this.done || !this.armed || this.gotTile) return;
    this.startTimer();
  }

  /** After a failure with nowhere to fall back to: a tile arrived, so watch for the next outage. */
  reset(): void {
    this.done = false;
    this.consecutiveErrors = 0;
    this.runStartedAt = null;
    this.gotTile = true;
    this.stopTimer();
  }

  /** True once it has called `onFail` (until `reset`). */
  get failed(): boolean {
    return this.done;
  }

  dispose(): void {
    this.done = true;
    this.stopTimer();
  }

  private startTimer(): void {
    this.stopTimer();
    this.timer = this.setTimer(
      () => this.fail(`no tile within ${this.timeoutMs} ms of the source loading`),
      this.timeoutMs,
    );
  }

  private fail(reason: string): void {
    if (this.done) return;
    this.stopTimer();
    if (!this.isOnline()) {
      // Offline: neither basemap can load. Start counting afresh when we're back.
      this.consecutiveErrors = 0;
      this.runStartedAt = null;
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

/** The status after a primary tile arrives: a basemap that was loading or "failed" is working. */
export function statusAfterTile(status: BasemapStatus): BasemapStatus {
  return status === 'loading' || status === 'failed' ? 'primary' : status;
}

/** Hosts the map may talk to: OpenFreeMap, plus whatever the fallback and the caller add. */
export const OPENFREEMAP_HOST = 'tiles.openfreemap.org';

export function allowedHosts(
  fallback: MapFallback | null | undefined,
  extra: string[] = [],
): Set<string> {
  const hosts = new Set<string>([OPENFREEMAP_HOST, ...extra]);
  for (const url of [fallback?.pmtilesUrl, fallback?.styleUrl]) {
    const host = url ? hostOf(url.replace(/^pmtiles:\/\//, '')) : null;
    if (host) hosts.add(host);
  }
  return hosts;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url, window.location.href).host;
  } catch {
    return null;
  }
}

/**
 * Whether a MapLibre request (a style, TileJSON, tile, glyph or sprite) may go out.
 * Same-origin, blob and data URLs are fine; so are the allowed hosts. `pmtiles://`
 * URLs are checked by the archive's own host.
 */
export function isRequestAllowed(url: string, hosts: ReadonlySet<string>): boolean {
  if (/^(?:blob|data):/i.test(url)) return true;
  const host = hostOf(url.replace(/^pmtiles:\/\//, ''));
  if (host === null) return false;
  return host === window.location.host || hosts.has(host);
}

/** Whether a MapLibre `error` event is about the primary basemap being unreachable. */
export function isBasemapOutage(event: MapErrorLike): boolean {
  if (event.sourceId !== PRIMARY_SOURCE_ID) return false;
  const status = event.error?.status;
  if (status === undefined) return true; // "Failed to fetch": DNS, TLS, offline, aborted by the network
  if (status === 404 || status === 204) return false;
  return status === 0 || status >= 400;
}
