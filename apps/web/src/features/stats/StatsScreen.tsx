import { useNavigate } from 'react-router';
import { Screen, useDocumentTitle } from '../../app/Screen';
import { strings } from '../../strings';
import { Button } from '../../ui/Button';
import { EmptyState } from '../../ui/EmptyState';

/** Placeholder until T20 adds the totals and averages; empty until the first walk. */
export function StatsScreen() {
  useDocumentTitle(strings.stats.title);
  const navigate = useNavigate();
  return (
    <Screen>
      <h1 className="font-display text-display-l font-black">{strings.stats.title}</h1>
      <EmptyState
        className="mt-space-6"
        title={strings.stats.emptyTitle}
        body={strings.stats.emptyBody}
        action={
          <Button onPress={() => navigate('/', { replace: true })}>
            {strings.stats.emptyAction}
          </Button>
        }
      />
    </Screen>
  );
}
