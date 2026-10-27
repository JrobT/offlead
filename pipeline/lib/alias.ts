// Choosing which OSM park an OS Open Greenspace site is an alias of.

export interface AliasPair {
  osId: string;
  osName: string | null;
  /** `osm:w123` etc. */
  osmId: string;
  /** area(OS ∩ OSM) / area(OS) */
  covOs: number;
  /** area(OS ∩ OSM) / area(OS ∪ OSM) */
  iou: number;
}

/** An OS site must be covered by more than this fraction of itself to be an alias. */
export const OVERLAP_THRESHOLD = 0.8;

const EPS = 1e-9;

/**
 * Keeps, per OS site, the best-matching OSM polygon. Best means highest
 * IoU, so a park that is 93% covered by its own OSM park beats a nature
 * reserve that merely contains it (IoU tiny). Ties go to the lower OSM id,
 * so the result doesn't depend on file order.
 */
export class AliasSelector {
  private best = new Map<string, AliasPair>();

  constructor(private threshold = OVERLAP_THRESHOLD) {}

  offer(pair: AliasPair): void {
    if (pair.covOs <= this.threshold) return;
    const prev = this.best.get(pair.osId);
    if (
      !prev ||
      pair.iou > prev.iou + EPS ||
      (Math.abs(pair.iou - prev.iou) <= EPS && pair.osmId < prev.osmId)
    ) {
      this.best.set(pair.osId, pair);
    }
  }

  has(osId: string): boolean {
    return this.best.has(osId);
  }

  get size(): number {
    return this.best.size;
  }

  /** OSM park id -> the OS ids aliased to it, and an OS name to fall back on. */
  byOsm(): Map<string, { aliases: string[]; fallbackName: string | null }> {
    const out = new Map<
      string,
      { aliases: string[]; fallbackName: string | null; bestIou: number }
    >();
    const sorted = [...this.best.values()].sort((a, b) => (a.osId < b.osId ? -1 : 1));
    for (const p of sorted) {
      const entry = out.get(p.osmId) ?? { aliases: [], fallbackName: null, bestIou: -1 };
      entry.aliases.push(`os:${p.osId}`);
      if (p.osName && p.iou > entry.bestIou) {
        entry.fallbackName = p.osName;
        entry.bestIou = p.iou;
      }
      out.set(p.osmId, entry);
    }
    return out;
  }
}
