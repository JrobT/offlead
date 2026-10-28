// Scrubbing for crash reports (SPEC §13: "Sentry scrubs coordinates"). A report
// leaves the device only after `scrubEvent` has removed anything that could
// place the walker or identify the install:
//   - values under keys that name a position, a route or an id (lat, lng,
//     coordinates, start, geometry, installId, parkId, loopId, ...);
//   - number pairs that look like a position, in text ("51.4617, -0.1385",
//     "lat=51.46") and as arrays ([-0.1385, 51.4617], lists of them);
//   - URLs' query strings and fragments (and any pair left in the path);
//   - map tile URLs (their z/x/y name the area), and console, tile, /geocode and
//     /park-scores breadcrumbs, which are dropped whole;
//   - UUIDs, 64-hex install hashes, park ids (osm:w123, os:...) and loop ids (l_...);
//   - the user, request headers, cookies and body: Sentry's own attachments.
// It also redacts bare decimals with 4+ places (11 m or finer): in a crash
// report those are nearly always positions, and never needed to find a bug.

export const REDACTED = '[redacted]';
export const POSITION = '[position]';
export const ID = '[id]';

const SENSITIVE_KEY =
  /^(lat|lng|lon|long|latitude|longitude|coords?|coordinates?|position|location|start|end|from|to|origin|bbox|bounds|extent|point|points|centre|center|geometry|polyline|track|fixes|line|home|postcode|address|installid|installhash|install_id|install_hash|parkid|park_id|loopid|loop_id|walkid|walk_id|requestid|request_id|deviceid|device_id|userid|user_id|email|ip_address|cookies?|authorization|password|token|apikey|api_key|dsn)$/i;

// Two numbers with 2+ decimals (about 1 km or finer); not a version like 1.2.3, 12.5.
const PAIR = /(?<![\d.])-?\d{1,3}\.\d{2,}\s*[,;/]\s*-?\d{1,3}\.\d{2,}(?![\d.])/g;
const KEYED_NUMBER = /\b(lat|lng|lon|long|latitude|longitude)(["']?\s*[:=]\s*)-?\d+(?:\.\d+)?/gi;
const LONG_DECIMAL = /-?\d{1,3}\.\d{4,}/g;
// Map tile and glyph requests: the z/x/y in a tile URL names the area a walker is in
// (MapLibre errors and `tileCache.ts` `httpError` carry them in messages).
const TILE_URL = /\b(?:offlead-cache|https?):\/\/tiles\.openfreemap\.org\/[^\s"'<>]*/gi;
const TILE_PATH = /\/\d{1,2}\/\d{1,7}\/\d{1,7}\.(?:pbf|mvt|png|jpe?g|webp)\b/gi;
const URL_QUERY = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s?#"'<>]*|\B\/[\w./~%@-]+)[?#][^\s"'<>]*/gi;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
// 64 hex = an install hash. Sentry's own event and trace ids are 32 hex and must survive.
const HEX_ID = /\b[0-9a-f]{64}\b/gi;
const PARK_ID = /\b(?:osm:[nwr]\d+|os:[A-Za-z0-9{}-]{4,})/g;
const LOOP_ID = /\bl_[0-9a-z]{6,}\b/g;

/** Scrubs one string: urls first (drops queries), then positions, then ids. */
export function scrubString(text: string): string {
  return text
    .replace(TILE_URL, '[map-tile-url]')
    .replace(TILE_PATH, '/[tile]')
    .replace(URL_QUERY, '$1')
    .replace(KEYED_NUMBER, `$1$2${REDACTED}`)
    .replace(PAIR, POSITION)
    .replace(LONG_DECIMAL, POSITION)
    .replace(UUID, ID)
    .replace(HEX_ID, ID)
    .replace(PARK_ID, ID)
    .replace(LOOP_ID, ID);
}

/** Where the app asks for something near the walker. Their breadcrumbs say nothing a bug report needs. */
const LOCATION_REQUEST = /\/(?:geocode|park-scores)(?:[/?#]|$)|\btiles\.openfreemap\.org\b/i;

/**
 * False for a breadcrumb that must never be kept: console output (it can print
 * anything, and nothing else here is ever allowed to log a position) and the
 * fetch/xhr calls for tiles, postcodes and park scores.
 */
export function keepBreadcrumb(crumb: unknown): boolean {
  if (!crumb || typeof crumb !== 'object') return false;
  const c = crumb as { category?: unknown; data?: { url?: unknown } };
  if (c.category === 'console') return false;
  const url = c.data?.url;
  return !(typeof url === 'string' && LOCATION_REQUEST.test(url));
}

function isNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** [lng, lat] or [lat, lng] (optionally with an altitude): two plausible degrees, at least one fractional. */
function looksLikePosition(a: unknown[]): boolean {
  if (a.length < 2 || a.length > 3 || !a.every(isNumber)) return false;
  const [x, y] = a as number[];
  return (
    Math.abs(x!) <= 180 && Math.abs(y!) <= 180 && (!Number.isInteger(x) || !Number.isInteger(y))
  );
}

/** [west, south, east, north]: four plausible degrees, at least two with a fractional part. */
function looksLikeBox(a: unknown[]): boolean {
  return (
    a.length === 4 &&
    a.every((n) => isNumber(n) && Math.abs(n) <= 180) &&
    a.filter((n) => !Number.isInteger(n)).length >= 2
  );
}

/** A bare coordinate: a finite, non-integer number in [-180, 180] with 4 or more decimals. */
function looksLikeDegrees(n: number): boolean {
  if (!Number.isFinite(n) || Number.isInteger(n) || Math.abs(n) > 180) return false;
  return /\.\d{4,}/.test(String(n)) && !/e/i.test(String(n));
}

const MAX_DEPTH = 12;

/** A deep copy with sensitive keys and values scrubbed. Cycles and deep nesting become '[redacted]'. */
export function scrubValue(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return scrubString(value);
  if (typeof value === 'number') return looksLikeDegrees(value) ? POSITION : value;
  if (value === null || typeof value !== 'object') return value;
  if (depth > MAX_DEPTH || seen.has(value)) return REDACTED;
  seen.add(value);
  if (Array.isArray(value)) {
    if (looksLikePosition(value) || looksLikeBox(value)) return POSITION;
    return value.map((v) => scrubValue(v, depth + 1, seen));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = SENSITIVE_KEY.test(k) ? REDACTED : scrubValue(v, depth + 1, seen);
  }
  return out;
}

/** A Sentry event (or breadcrumb) with nothing that could carry a position or an id. */
export function scrubEvent<T extends object>(event: T): T {
  const scrubbed = scrubValue(event) as Record<string, unknown>;
  // Sentry's own envelope fields that identify the person or the session.
  // No id, and a placeholder IP. Sentry's servers infer the request's IP for
  // browser errors when the event has none (null counts as none), then look
  // up a city from it before the project setting "Prevent Storing of IP
  // Addresses" deletes the IP (seen on OFFLEAD-1 and -2). A placeholder
  // leaves nothing to infer or look up; the setting then removes it too.
  scrubbed.user = { ip_address: '0.0.0.0' };
  delete scrubbed.server_name;
  if (Array.isArray(scrubbed.breadcrumbs)) {
    scrubbed.breadcrumbs = scrubbed.breadcrumbs.filter(keepBreadcrumb);
  }
  const request = scrubbed.request;
  if (request && typeof request === 'object') {
    const r = request as Record<string, unknown>;
    delete r.headers;
    delete r.cookies;
    delete r.data;
    delete r.query_string;
  }
  return scrubbed as T;
}
