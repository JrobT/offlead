// T12 replaces this
import { useLocation } from 'react-router';
import { Screen, useDocumentTitle } from '../../app/Screen';
import { useGoBack } from '../../app/back';
import { Button } from '../../ui/Button';
import { loopStrings } from '../loops/loopStrings';

/** Stand-in for the walking screen: shows which loop Start was pressed on. */
export function WalkingPlaceholder() {
  const t = loopStrings.walking;
  useDocumentTitle(t.title);
  const goBack = useGoBack();
  const state = useLocation().state as { loopId?: string; loop?: { autoName?: string } } | null;
  return (
    <Screen insetTop>
      <h1 className="font-display text-display-l font-black">{t.title}</h1>
      <p
        data-testid="walking-loop"
        data-loop-id={state?.loopId ?? ''}
        className="mt-space-3 text-body"
      >
        {state?.loop?.autoName ?? ''}
      </p>
      <p className="mt-space-2 text-body text-text-muted">{t.body}</p>
      <Button variant="secondary" className="mt-space-4" onPress={goBack}>
        {t.back}
      </Button>
    </Screen>
  );
}
