import type { Walk } from '@offlead/core';

export type ListItem =
  | { kind: 'header'; key: string; label: string; count: number }
  | { kind: 'walk'; key: string; walk: Walk };

const month = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' });

/** Newest-first walks as a flat list: a month header, then that month's walks. */
export function groupByMonth(walks: readonly Walk[]): ListItem[] {
  const items: ListItem[] = [];
  let current = '';
  let header: Extract<ListItem, { kind: 'header' }> | undefined;
  for (const walk of walks) {
    const d = new Date(walk.startedAt);
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    if (key !== current) {
      current = key;
      header = { kind: 'header', key: `h-${key}`, label: month.format(d), count: 0 };
      items.push(header);
    }
    header!.count += 1;
    items.push({ kind: 'walk', key: walk.id, walk });
  }
  return items;
}
