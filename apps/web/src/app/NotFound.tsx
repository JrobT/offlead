import { useNavigate } from 'react-router';
import { strings } from '../strings';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { Screen, useDocumentTitle } from './Screen';

/** Unknown URLs, including `/dev/*` in production builds. */
export function NotFound() {
  useDocumentTitle(strings.notFound.title);
  const navigate = useNavigate();
  return (
    <main className="min-h-dvh bg-bg text-text">
      <Screen insetTop>
        <EmptyState
          as="h1"
          className="mt-space-5"
          pose="oops"
          title={strings.notFound.title}
          body={strings.notFound.body}
          action={
            <Button onPress={() => navigate('/', { replace: true })}>
              {strings.notFound.action}
            </Button>
          }
        />
      </Screen>
    </main>
  );
}
