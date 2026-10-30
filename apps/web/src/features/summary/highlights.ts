// Achievement chips on the summary (S1, SPEC F6): worked out on the phone from
// its own walks, never a server, and shown only when true. At most 3, in this
// order: first walk, new parks, longest this month, greenest this week.
import type { Walk } from '@offlead/core';
import type { OffleadDB } from '../../lib/db/schema';

export type HighlightKind = 'first' | 'newParks' | 'longestMonth' | 'greenestWeek';

export interface Highlight {
  kind: HighlightKind;
  /** For "N new parks". */
  count?: number;
}

export const MAX_HIGHLIGHTS = 3;

/** What the rules read of a walk. */
export type WalkFacts = Pick<Walk, 'id' | 'startedAt' | 'distanceM' | 'greenShare'>;

/** Local midnight on the Monday of `t`'s week, and the Monday after (UK weeks). */
export function weekOf(t: number): [number, number] {
  const d = new Date(t);
  const back = (d.getDay() + 6) % 7;
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate() - back);
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() - back + 7);
  return [start.getTime(), end.getTime()];
}

/** The first moment of `t`'s local calendar month, and of the next one. */
export function monthOf(t: number): [number, number] {
  const d = new Date(t);
  return [
    new Date(d.getFullYear(), d.getMonth(), 1).getTime(),
    new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime(),
  ];
}

const within = (t: number, [from, to]: [number, number]) => t >= from && t < to;
/** Distances compare at the precision the card shows (0.1 km; a tenth of a mile is coarser). */
const tenths = (m: number) => Math.round(m / 100);
/** Green shares compare in whole percent, as shown. */
const percent = (g: number) => Math.round(g * 100);

/**
 * The chips for `walk`, given the phone's other finished walks around it (`others`, any
 * order, the walk itself and drafts already left out) and whether any earlier walk or park
 * is known (`earlier`). Pure.
 */
export function pickHighlights(
  walk: WalkFacts & Pick<Walk, 'newParks'>,
  others: readonly WalkFacts[],
  earlier: boolean,
): Highlight[] {
  const chips: Highlight[] = [];
  if (!earlier) chips.push({ kind: 'first' });
  if (walk.newParks.length > 0) chips.push({ kind: 'newParks', count: walk.newParks.length });

  const month = monthOf(walk.startedAt);
  const sameMonth = others.filter((w) => within(w.startedAt, month));
  if (
    sameMonth.length > 0 &&
    sameMonth.every((w) => tenths(walk.distanceM) > tenths(w.distanceM))
  ) {
    chips.push({ kind: 'longestMonth' });
  }

  const week = weekOf(walk.startedAt);
  // 0 is "not measured" (a free walk): it is never compared, and never wins.
  const sameWeek = others.filter((w) => within(w.startedAt, week) && w.greenShare > 0);
  if (
    walk.greenShare > 0 &&
    sameWeek.length > 0 &&
    sameWeek.every((w) => percent(walk.greenShare) > percent(w.greenShare))
  ) {
    chips.push({ kind: 'greenestWeek' });
  }
  return chips.slice(0, MAX_HIGHLIGHTS);
}

/**
 * Reads what the rules need from Dexie: the finished walks in the walk's week and month
 * (one indexed range), and whether any finished walk started, or any park was first seen,
 * before it. A few dozen rows at most; the summary calls it after the card starts drawing.
 */
export async function loadHighlights(db: OffleadDB, walk: Walk): Promise<Highlight[]> {
  const [weekStart, weekEnd] = weekOf(walk.startedAt);
  const [monthStart, monthEnd] = monthOf(walk.startedAt);
  const finished = (w: Walk) => w.id !== walk.id && !w.recording;
  const [around, earlierWalk, earlierPark] = await Promise.all([
    db.walks
      .where('startedAt')
      .between(Math.min(weekStart, monthStart), Math.max(weekEnd, monthEnd), true, false)
      .filter(finished)
      .toArray(),
    db.walks.where('startedAt').below(walk.startedAt).filter(finished).first(),
    db.parksSeen.where('firstSeenAt').below(walk.startedAt).first(),
  ]);
  return pickHighlights(walk, around, Boolean(earlierWalk ?? earlierPark));
}
