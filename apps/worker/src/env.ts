export interface Env {
  /** Comma-separated CORS allowlist; also the Origin allowlist for POST /loops. */
  ALLOWED_ORIGINS: string;
  /** openrouteservice key (`wrangler secret put ORS_API_KEY`, `.dev.vars` locally). */
  ORS_API_KEY?: string;
  /** Workers Rate Limiting binding (see wrangler.toml). Absent in tests and plain Node. */
  LOOPS_LIMITER?: RateLimit;
}
