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
  /**
   * `true` when the GraphHopper host bills per request: then its daily budget
   * fails closed when D1 cannot be read. Otherwise (a fixed-price host, or none
   * chosen yet) it fails open, since there is nothing to bill (review M2).
   */
  GRAPHHOPPER_METERED?: string;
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
  /** Kill switch for GET /data: only the exact value `on` serves dog data from R2; anything else (or unset) is off. */
  DATA_SERVING?: string;
  /** R2 bucket `offlead-data` (dog pins and green PMTiles). Read only, by GET /data, never listed. */
  DATA?: R2Bucket;
  /** Workers Rate Limiting binding for GET /data (per IP, per minute). */
  DATA_LIMITER?: RateLimit;
  /** Daily cap on R2 reads by GET /data, all callers (default 3,000; lower-only). */
  DATA_R2_DAILY_BUDGET?: string;
  /** Daily cap on R2 reads by GET /data per IP (default 150; lower-only). */
  DATA_R2_DAILY_IP_SHARE?: string;
  /** D1 database (reports, parks, counters, limits). */
  DB?: D1Database;
  /** Kill switch for POST /loops and POST /route-home: `off` answers 503 before any D1 or upstream call (src/limits.ts). */
  ROUTING_SERVING?: string;
  /** Kill switch for POST /reports and GET /park-scores. */
  REPORTS_SERVING?: string;
  /** Kill switch for POST /events. */
  EVENTS_SERVING?: string;
  /** Lower-only overrides of the global daily caps in LIMITS (src/limits.ts, docs/runbook.md). */
  LOOPS_DAILY_ROWS?: string;
  ROUTE_HOME_DAILY_ROWS?: string;
  REPORTS_DAILY_WRITES?: string;
  EVENTS_DAILY_WRITES?: string;
  PARK_SCORES_DAILY_ROWS?: string;
  GEOCODE_DAILY_BUDGET?: string;
  GRAPHHOPPER_DAILY_BUDGET?: string;
}
