import { useLocation, useNavigate, Navigate } from 'react-router';
import { Screen, useDocumentTitle } from '../../app/Screen';
import { useGoBack } from '../../app/back';
import { ActiveWalk } from './ActiveWalk';
import { summaryPath } from './paths';
import { RecoveryPrompt } from './RecoveryPrompt';
import { useWalkingEntry } from './useWalkingEntry';
import { walkingStrings } from './walkingStrings';

/**
 * The walking screen's route (SPEC J2). Arrives with `WalkingRouteState` from
 * the loops screen and starts recording; arrives with none after a reload or a
 * relaunch, and offers to resume or save the walk that was recording.
 */
export function WalkingScreen() {
  const { state, key } = useLocation();
  const navigate = useNavigate();
  const goBack = useGoBack();
  const { entry, resume } = useWalkingEntry(state, key);
  useDocumentTitle(walkingStrings.title);

  switch (entry.kind) {
    case 'checking':
      return (
        <main data-testid="walking-checking" aria-busy="true" className="min-h-dvh bg-bg text-text">
          <Screen insetTop>
            <h1 className="m-0 font-display text-subtitle font-extrabold">
              {walkingStrings.recovery.checking}
            </h1>
          </Screen>
        </main>
      );
    case 'leave':
      return <Navigate to="/" replace />;
    case 'prompt':
      return (
        <RecoveryPrompt
          draft={entry.draft}
          loop={entry.loop}
          onResume={() => resume(entry.draft, entry.loop)}
          onSaved={(walkId) => void navigate(summaryPath(walkId), { replace: true })}
          onDiscarded={() => void navigate('/', { replace: true })}
        />
      );
    case 'record':
      return (
        <ActiveWalk
          plan={entry.plan}
          onFinished={(id) => void navigate(summaryPath(id), { replace: true })}
          onBack={goBack}
        />
      );
  }
}
