import type { D1Migration } from '@cloudflare/vitest-plugin';

declare global {
  namespace Cloudflare {
    interface Env {
      ALLOWED_ORIGINS: string;
      DB: D1Database;
      LOOPS_LIMITER: RateLimit;
      API_LIMITER: RateLimit;
      DATA_LIMITER: RateLimit;
      DATA: R2Bucket;
      DATA_SERVING: string;
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
