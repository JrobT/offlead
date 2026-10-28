import type { Walk } from '@offlead/core';
import { useEffect, useState } from 'react';
import { finishedWalks } from '../../lib/db/walks';
import type { OffleadDB } from '../../lib/db/schema';

export type WalksState =
  { status: 'loading' } | { status: 'error' } | { status: 'ready'; walks: Walk[] };

/** Reads the finished walks once. `database` is for tests; the app uses its own. */
export function useFinishedWalks(database?: OffleadDB): WalksState {
  const [state, setState] = useState<WalksState>({ status: 'loading' });
  useEffect(() => {
    let cancelled = false;
    finishedWalks(database).then(
      (walks) => !cancelled && setState({ status: 'ready', walks }),
      () => !cancelled && setState({ status: 'error' }),
    );
    return () => {
      cancelled = true;
    };
  }, [database]);
  return state;
}
