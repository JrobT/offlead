// T11 replaces this
import { useLocation } from 'react-router';
import { Screen, useDocumentTitle } from '../../app/Screen';
import type { LoopQuery } from './contract';

/** Stand-in for the route options screen: shows the query the goal screen sent. */
export function LoopsPlaceholder() {
  useDocumentTitle('Loops');
  const query = (useLocation().state as LoopQuery | null) ?? null;
  return (
    <Screen insetTop>
      <h1 className="font-display text-display-l font-black">Loops</h1>
      <pre data-testid="loop-query" className="mt-space-3 font-body text-small whitespace-pre-wrap">
        {query ? JSON.stringify(query, null, 2) : 'No query'}
      </pre>
    </Screen>
  );
}
