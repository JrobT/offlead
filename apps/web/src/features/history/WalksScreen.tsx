import { useNavigate } from 'react-router';
import { Screen, useDocumentTitle } from '../../app/Screen';
import { strings } from '../../strings';
import { Button } from '../../ui/Button';
import { EmptyState } from '../../ui/EmptyState';

/** Placeholder until T19 lists favourites and history; always empty for now. */
export function WalksScreen() {
  useDocumentTitle(strings.walks.title);
  const navigate = useNavigate();
  return (
    <Screen>
      <h1 className="font-display text-display-l font-black">{strings.walks.title}</h1>
      <EmptyState
        className="mt-space-6"
        title={strings.walks.emptyTitle}
        body={strings.walks.emptyBody}
        action={
          <Button onPress={() => navigate('/', { replace: true })}>
            {strings.walks.emptyAction}
          </Button>
        }
      />
    </Screen>
  );
}
