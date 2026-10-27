export type Counts = Record<string, number>;

export interface CountRow {
  category: string;
  baseline: number | null;
  current: number;
  /** Fractional change, e.g. -0.3 for a 30% drop. Null with no baseline. */
  change: number | null;
  failed: boolean;
}

/** A drop smaller than this many features is noise, whatever the percentage. */
export const MIN_ABS_DROP = 10;

/**
 * Compare a build's counts with the baseline. A category fails when it
 * drops by more than `maxDrop` (default 20%) and by at least `minAbsDrop` features. A category missing from the
 * baseline, or with a baseline of 0, cannot fail.
 */
export function checkDrops(
  baseline: Counts | null,
  current: Counts,
  maxDrop = 0.2,
  minAbsDrop = MIN_ABS_DROP,
): CountRow[] {
  const categories = [...new Set([...Object.keys(baseline ?? {}), ...Object.keys(current)])];
  return categories.sort().map((category) => {
    const cur = current[category] ?? 0;
    const base = baseline?.[category];
    if (base === undefined || base <= 0) {
      return { category, baseline: base ?? null, current: cur, change: null, failed: false };
    }
    const change = (cur - base) / base;
    // Small categories (dog_pub, dog_park) wobble from week to week: a drop only
    // counts once it is also at least `minAbsDrop` features.
    const failed = -change > maxDrop && base - cur >= minAbsDrop;
    return { category, baseline: base, current: cur, change, failed };
  });
}

export function formatTable(rows: CountRow[]): string {
  const w = Math.max(8, ...rows.map((r) => r.category.length));
  const line = (a: string, b: string, c: string, d: string, e: string) =>
    `${a.padEnd(w)}  ${b.padStart(10)}  ${c.padStart(10)}  ${d.padStart(8)}  ${e}`;
  const out = [line('category', 'baseline', 'current', 'change', 'status')];
  out.push('-'.repeat(w + 40));
  for (const r of rows) {
    out.push(
      line(
        r.category,
        r.baseline === null ? '-' : String(r.baseline),
        String(r.current),
        r.change === null ? '-' : `${(r.change * 100).toFixed(1)}%`,
        r.failed ? 'FAIL' : 'ok',
      ),
    );
  }
  return out.join('\n');
}
