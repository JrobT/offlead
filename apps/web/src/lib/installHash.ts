// The install hash the Worker's rate limits and counters see (SPEC F14, F15,
// §13 privacy): SHA-256 of the install id, salted with the week, as 64 lower-
// case hex characters (`LoopsRequestSchema.installHash`). The raw
// `Settings.installId` never leaves the device; the hash changes every week,
// so the server cannot link one week's requests to the next.

const DAY_MS = 86_400_000;
/** 1 January 1970 was a Thursday: shifting by 3 days makes weeks start on Monday (UTC). */
const MONDAY_SHIFT_DAYS = 3;
/** Versioned, so a future change of scheme cannot collide with this one. */
const DOMAIN = 'offlead-install-v1';

/** Weeks since the Monday before the epoch, in UTC: the salt. */
export function installWeek(now = Date.now()): number {
  return Math.floor((Math.floor(now / DAY_MS) + MONDAY_SHIFT_DAYS) / 7);
}

function toHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const memo = new Map<string, Promise<string>>();

/**
 * SHA-256(`offlead-install-v1:<week>:<installId>`) as hex. Memoised per id
 * and week (one digest a week, not one per request). Rejects when Web Crypto
 * is unavailable (an insecure context); callers then send no hash.
 */
export function installHash(installId: string, now = Date.now()): Promise<string> {
  const message = `${DOMAIN}:${installWeek(now)}:${installId}`;
  let hash = memo.get(message);
  if (!hash) {
    hash = crypto.subtle
      .digest('SHA-256', new TextEncoder().encode(message))
      .then(toHex)
      .catch((error: unknown) => {
        memo.delete(message);
        throw error;
      });
    if (memo.size >= 8) memo.clear();
    memo.set(message, hash);
  }
  return hash;
}
