import type { D1Migration } from '@cloudflare/vitest-plugin';

declare global {
  namespace Cloudflare {
    interface Env {
      ALLOWED_ORIGINS: string;
      DB: D1Database;
      LOOPS_LIMITER: RateLimit;
      API_LIMITER: RateLimit;
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
