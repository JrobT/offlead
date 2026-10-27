export interface Env {
  /** Comma-separated CORS allowlist; also the Origin allowlist for the POST routes. */
  ALLOWED_ORIGINS: string;
  /** openrouteservice key (`wrangler secret put ORS_API_KEY`, `.dev.vars` locally). Fallback router. */
  ORS_API_KEY?: string;
  /** Overrides the ORS directions URL (local fakes only). */
  ORS_URL?: string;
  /** Daily cap on ORS calls (default 1,800 of the key's 2,000). */
  ORS_DAILY_BUDGET?: string;
  /** Base URL of the self-hosted GraphHopper (no trailing slash needed). Unset = ORS only. */
  GRAPHHOPPER_URL?: string;
  /** Optional shared secret, sent to GraphHopper as `Authorization: Bearer`. */
  GRAPHHOPPER_TOKEN?: string;
  /** GraphHopper profile name (default `foot`). */
  GRAPHHOPPER_PROFILE?: string;
  /** Overrides the postcodes.io base URL (local fakes only). */
  POSTCODES_URL?: string;
  /** Workers Rate Limiting binding for POST /loops (see wrangler.toml). Absent in plain Node. */
  LOOPS_LIMITER?: RateLimit;
  /** Workers Rate Limiting binding for every other route. */
  API_LIMITER?: RateLimit;
  /** D1 database (reports, counters, limits). Local only until the Cloudflare login exists. */
  DB?: D1Database;
}
