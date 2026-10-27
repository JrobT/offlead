export interface Env {
  /** `production` in [env.production]: upstream URL overrides are ignored there. */
  ENVIRONMENT?: string;
  /** Comma-separated CORS allowlist; also the Origin allowlist for the POST routes. */
  ALLOWED_ORIGINS: string;
  /** openrouteservice key (`wrangler secret put ORS_API_KEY`, `.dev.vars` locally). Fallback router. */
  ORS_API_KEY?: string;
  /** Overrides the ORS directions URL (local fakes only; ignored in production, https or localhost only). */
  ORS_URL?: string;
  /** Daily cap on ORS calls, all callers (default 1,800 of the key's 2,000). */
  ORS_DAILY_BUDGET?: string;
  /** Daily cap on ORS calls per IP address (default 100). */
  ORS_DAILY_IP_SHARE?: string;
  /** Base URL of the self-hosted GraphHopper (https, or localhost). Unset = ORS only. */
  GRAPHHOPPER_URL?: string;
  /** Optional shared secret, sent to GraphHopper as `Authorization: Bearer`. */
  GRAPHHOPPER_TOKEN?: string;
  /** GraphHopper profile for loops (default `foot_green_tuned`, the tuned server profile). */
  GRAPHHOPPER_PROFILE?: string;
  /** GraphHopper profile for walking home (default `foot`). */
  GRAPHHOPPER_ROUTE_PROFILE?: string;
  /** `true` sends only the tuning delta in `router/graphhopper-delta.json` with every loop request (for a server without the tuned profile). Off by default. */
  GRAPHHOPPER_CUSTOM_MODEL?: string;
  /** Overrides the postcodes.io base URL (local fakes only; ignored in production, https or localhost only). */
  POSTCODES_URL?: string;
  /** Secret for hashing report install hashes and IPs (`wrangler secret put REPORTS_SECRET`). */
  REPORTS_SECRET?: string;
  /** Secret for hashing the subjects of limit counters (`wrangler secret put LIMITS_SECRET`). */
  LIMITS_SECRET?: string;
  /** Reports older than this many days are deleted by the daily cron (default 90). */
  REPORTS_RETENTION_DAYS?: string;
  /** Workers Rate Limiting binding for POST /loops (see wrangler.toml). Absent in plain Node. */
  LOOPS_LIMITER?: RateLimit;
  /** Workers Rate Limiting binding for every other route. */
  API_LIMITER?: RateLimit;
  /** D1 database (reports, parks, counters, limits). Local only until the Cloudflare login exists. */
  DB?: D1Database;
}
