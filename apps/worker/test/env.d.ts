import type { D1Migration } from '@cloudflare/vitest-plugin';

declare global {
  namespace Cloudflare {
    interface Env {
      ALLOWED_ORIGINS: string;
      DB: D1Database;
      DATA: R2Bucket;
      DATA_SERVING: string;
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
