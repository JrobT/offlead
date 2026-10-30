/**
 * The daily R2 usage check (.github/workflows/r2-usage.yml): month-to-date
 * Class A and Class B operations and peak storage on the account, from
 * Cloudflare's GraphQL analytics, against half of R2's free tier. Cloudflare's
 * per-product usage alerts need a paid plan, and its budget alerts only fire
 * once money is spent, so this is the early warning: the job fails (and
 * GitHub emails the owner) long before anything is billed. See
 * docs/audits/spend.md.
 */

/** R2's free tier each month (https://developers.cloudflare.com/r2/pricing/). */
export const R2_FREE = {
  classA: 1_000_000,
  classB: 10_000_000,
  /** 10 GB-month, in bytes (decimal GB, the smaller reading). */
  storageBytes: 10 * 1000 ** 3,
} as const;

/** The job fails at this share of any free allowance. */
export const ALERT_SHARE = 0.5;

/** Class B operations (R2 pricing page). */
const CLASS_B = new Set([
  'HeadBucket',
  'HeadObject',
  'GetObject',
  'UsageSummary',
  'GetBucketEncryption',
  'GetBucketLocation',
  'GetBucketCors',
  'GetBucketLifecycleConfiguration',
]);
/** Operations R2 does not charge for. */
const FREE = new Set(['DeleteObject', 'DeleteObjects', 'DeleteBucket', 'AbortMultipartUpload']);

/** Class B, free, or else Class A: an action type this list doesn't know counts as the dearer class. */
export function operationClass(actionType: string): 'A' | 'B' | 'free' {
  if (CLASS_B.has(actionType)) return 'B';
  if (FREE.has(actionType)) return 'free';
  return 'A';
}

export const R2_USAGE_QUERY = `query R2Usage($accountTag: string!, $start: Date!, $end: Date!) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      ops: r2OperationsAdaptiveGroups(limit: 10000, filter: { date_geq: $start, date_leq: $end }) {
        sum { requests }
        dimensions { actionType bucketName }
      }
      storage: r2StorageAdaptiveGroups(limit: 10000, filter: { date_geq: $start, date_leq: $end }) {
        max { payloadSize metadataSize }
        dimensions { bucketName date }
      }
    }
  }
}`;

export interface R2UsageResponse {
  data?: {
    viewer?: {
      accounts?: {
        ops?: {
          sum: { requests: number };
          dimensions: { actionType: string; bucketName: string };
        }[];
        storage?: {
          max: { payloadSize: number; metadataSize: number };
          dimensions: { bucketName: string; date: string };
        }[];
      }[];
    };
  };
  errors?: { message: string }[] | null;
}

/** The first day of `now`'s UTC month, and `now`'s UTC day, as YYYY-MM-DD. */
export function monthToDate(now: Date): { start: string; end: string } {
  const end = now.toISOString().slice(0, 10);
  return { start: `${end.slice(0, 8)}01`, end };
}

export interface R2Usage {
  classA: number;
  classB: number;
  /** The most bytes stored on any one day this month, all buckets together. */
  peakStorageBytes: number;
  /** Operations per bucket and class, for the log. */
  byBucket: Record<string, { A: number; B: number }>;
}

/** Totals for the whole account (the free tier is per account), or throws on a GraphQL error. */
export function summarise(response: R2UsageResponse): R2Usage {
  if (response.errors?.length) {
    throw new Error(`GraphQL: ${response.errors.map((e) => e.message).join('; ')}`);
  }
  const account = response.data?.viewer?.accounts?.[0];
  if (!account)
    throw new Error('GraphQL: no account in the answer (check the account id and token)');
  const usage: R2Usage = { classA: 0, classB: 0, peakStorageBytes: 0, byBucket: {} };
  for (const row of account.ops ?? []) {
    const kind = operationClass(row.dimensions.actionType);
    if (kind === 'free') continue;
    const bucket = row.dimensions.bucketName || '(account)';
    usage.byBucket[bucket] ??= { A: 0, B: 0 };
    usage.byBucket[bucket][kind] += row.sum.requests;
    if (kind === 'A') usage.classA += row.sum.requests;
    else usage.classB += row.sum.requests;
  }
  const perDay = new Map<string, number>();
  for (const row of account.storage ?? []) {
    const bytes = row.max.payloadSize + row.max.metadataSize;
    perDay.set(row.dimensions.date, (perDay.get(row.dimensions.date) ?? 0) + bytes);
  }
  usage.peakStorageBytes = Math.max(0, ...perDay.values());
  return usage;
}

export interface UsageLine {
  name: string;
  used: number;
  free: number;
  share: number;
  over: boolean;
}

/** Each measure against its free allowance; `over` at ALERT_SHARE or more. */
export function judge(usage: R2Usage, alertShare = ALERT_SHARE): UsageLine[] {
  const line = (name: string, used: number, free: number): UsageLine => ({
    name,
    used,
    free,
    share: used / free,
    over: used >= free * alertShare,
  });
  return [
    line('Class A operations', usage.classA, R2_FREE.classA),
    line('Class B operations', usage.classB, R2_FREE.classB),
    line('Storage, peak day (bytes)', usage.peakStorageBytes, R2_FREE.storageBytes),
  ];
}
