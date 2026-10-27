// Router spike: picks the loops the compare page shows, shared by
// router-loops.ts (when generating) and router-summary.ts (when re-selecting
// stored results under another rule, e.g. a roundness floor or 8 seeds).

import { DUPLICATE_SHARE, nearShare, type Line } from '@offlead/core';
import { passes, rank, type LoopMetrics } from './router-metrics';

export interface Candidate {
  /** Seed, direction or waypoint-combination index. */
  n: number;
  metrics: LoopMetrics;
  /** The loop as shown (spurs cut). */
  line: Line;
}

export interface SelectOptions {
  /** Reject loops less round than this (default 0: no shape rule). */
  minRoundness?: number;
  /** Only candidates with n below this (e.g. 8 for seeds 0–7). */
  maxN?: number;
  /** Adds this × roundness to the rank (a "circuit" term; default 0). */
  roundnessWeight?: number;
}

export function passing(c: Candidate, opts: SelectOptions = {}): boolean {
  return c.n < (opts.maxN ?? Infinity) && passes(c.metrics, opts);
}

export function score(m: LoopMetrics, opts: SelectOptions = {}): number {
  return rank(m) + (opts.roundnessWeight ?? 0) * m.roundness;
}

/** Best 3 passing loops by score, skipping near-duplicates (core's 60% shared rule). */
export function pickBest(results: readonly Candidate[], opts: SelectOptions = {}): number[] {
  const order = results
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => passing(r, opts))
    .sort((a, b) => score(b.r.metrics, opts) - score(a.r.metrics, opts));
  const picks: number[] = [];
  for (const { r, i } of order) {
    const lines = picks.map((p) => results[p]!.line);
    if (lines.length && nearShare(r.line, lines) > DUPLICATE_SHARE) continue;
    picks.push(i);
    if (picks.length === 3) break;
  }
  return picks;
}
