import { useCallback, useState } from 'react';

export interface PresentItem<T> {
  item: T;
  key: string;
  /** False once the item has left `items`: pass it to `<Presence show>` so it plays its exit. */
  show: boolean;
  /**
   * True for an item added after the list first had items (an added place): enter with `grow`
   * and no stagger. The first batch, even one that loads late, is not new: it staggers in.
   */
  isNew: boolean;
  /** Pass to `<Presence onExited>`: drops the item once its exit has played. */
  onExited: () => void;
}

interface Kept<T> {
  item: T;
  key: string;
  show: boolean;
  isNew: boolean;
}

interface State<T> {
  items: readonly T[];
  kept: Kept<T>[];
  /** Whether the list has had items yet (the first batch is not "new"). */
  started: boolean;
}

/**
 * Keeps removed items in a list until their exit has played (DESIGN.md §5, M7): use it with
 * `<Presence>` for rows that can be deleted or added.
 *
 * ```tsx
 * const rows = usePresentItems(places, (p) => p.id);
 * rows.map(({ item, key, show, isNew, onExited }, i) => (
 *   <Presence as="li" key={key} show={show} index={isNew ? 0 : i} grow={isNew} onExited={onExited}>
 *     <PlaceRow place={item} />
 *   </Presence>
 * ));
 * ```
 *
 * A removed item stays where it was, after the item that was before it.
 */
export function usePresentItems<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
): PresentItem<T>[] {
  const [state, setState] = useState<State<T>>(() => ({
    items,
    kept: items.map((item) => ({ item, key: keyOf(item), show: true, isNew: false })),
    started: items.length > 0,
  }));

  let current = state;
  if (state.items !== items) {
    current = {
      items,
      kept: merge(state.kept, items, keyOf, state.started),
      started: state.started || items.length > 0,
    };
    setState(current);
  }

  const drop = useCallback((key: string) => {
    setState((s) => ({ ...s, kept: s.kept.filter((k) => k.show || k.key !== key) }));
  }, []);

  return current.kept.map((k) => ({ ...k, onExited: () => drop(k.key) }));
}

function merge<T>(
  previous: Kept<T>[],
  items: readonly T[],
  keyOf: (item: T) => string,
  started: boolean,
): Kept<T>[] {
  const before = new Map(previous.map((k) => [k.key, k]));
  const next: Kept<T>[] = items.map((item) => {
    const key = keyOf(item);
    const was = before.get(key);
    return { item, key, show: true, isNew: was ? was.isNew : started };
  });
  const present = new Set(next.map((k) => k.key));
  // Put each removed item back after the nearest item that came before it and is still here.
  previous.forEach((k, i) => {
    if (present.has(k.key)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j -= 1) {
      const prevKey = previous[j]?.key;
      const found = next.findIndex((n) => n.key === prevKey);
      if (found >= 0) {
        at = found + 1;
        break;
      }
    }
    next.splice(at, 0, { ...k, show: false });
    present.add(k.key);
  });
  return next;
}
