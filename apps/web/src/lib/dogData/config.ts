// Where the dog data (pins and green polygons, as PMTiles) is read from.
//
// R2 is live on the founder's account and every read of it costs money, so:
//
// - the app NEVER reads the bucket directly. `VITE_DATA_BASE` is a base URL
//   (no trailing slash needed) that serves `pins-gb.pmtiles`, `green-gb.pmtiles` and
//   `access-gb.pmtiles` with HTTP range support:
//     - development and tests: a local, Vite-served or stubbed path such as
//       `/dev-data` (nothing leaves the machine);
//     - production: a cached path in front of the bucket (T33's Worker route:
//       long `Cache-Control`, range requests cached). Until it is wired there
//       is no value, and the app shows no pins ("Dog spots aren't mapped here
//       yet."); loops still work;
// - a base that points at a bucket host (`*.r2.cloudflarestorage.com`,
//   `*.r2.dev`) is refused, so a wrong value can't turn into a request per pan;
// - in development builds only, `localStorage['offlead:dataBase']` overrides
//   the env value (the e2e tests use it, so no spec needs a different build).

export const DATA_BASE_STORAGE_KEY = 'offlead:dataBase';
export const PINS_FILE = 'pins-gb.pmtiles';
export const GREEN_FILE = 'green-gb.pmtiles';
/** England's open access land (T41); the loops screen reads it to say a loop crosses some. */
export const ACCESS_FILE = 'access-gb.pmtiles';

/** Hostnames that are the bucket itself (or its public dev URL), never a cached path. */
const BUCKET_HOSTS = [/(^|\.)r2\.cloudflarestorage\.com$/i, /(^|\.)r2\.dev$/i];

export function isBucketHost(host: string): boolean {
  return BUCKET_HOSTS.some((pattern) => pattern.test(host));
}

export interface DogDataUrls {
  /** Absolute URL of the pins archive. */
  pins: string;
  /** Absolute URL of the green archive. */
  green: string;
  /** Absolute URL of the open access land archive (England). */
  access: string;
  /** The host the archives are on, for the map's allow-list. */
  host: string;
}

/**
 * The archives' URLs for a base URL, or null when there is none or it is the
 * bucket. A relative base (`/dev-data`) is read against the page's address.
 */
export function dogDataUrls(
  base: string | null | undefined,
  page: string = typeof location === 'undefined' ? 'http://localhost/' : location.href,
): DogDataUrls | null {
  const raw = base?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw, page);
  } catch {
    console.warn('[dogData] VITE_DATA_BASE is not a URL; no dog spots will load');
    return null;
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || isBucketHost(url.hostname)) {
    console.warn('[dogData] refusing a data base that is the bucket or not http(s)');
    return null;
  }
  const root = `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  return {
    pins: `${root}/${PINS_FILE}`,
    green: `${root}/${GREEN_FILE}`,
    access: `${root}/${ACCESS_FILE}`,
    host: url.host,
  };
}

function storedBase(): string | null {
  if (!import.meta.env.DEV) return null;
  try {
    return localStorage.getItem(DATA_BASE_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** The configured dog-data URLs, or null: no pins, no extra green, no requests. */
export function configuredDogData(): DogDataUrls | null {
  const base = storedBase() ?? (import.meta.env.VITE_DATA_BASE as string | undefined);
  return dogDataUrls(base);
}
