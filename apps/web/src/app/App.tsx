import { PaywallHost } from '../features/unlock/PaywallHost';
import { SharedLoopGate } from '../features/share/SharedLoopGate';
import { RecoveryGate } from '../features/walking/RecoveryGate';
import { AndroidBackButton } from './AndroidBackButton';
import { StaleBanner } from './StaleBanner';
import { RouteFocus } from './RouteFocus';
import { AppRoutes, prepareRoute } from './routes';
import { TransitionRouter } from './TransitionRouter';

/**
 * Router (with screen transitions, M1), the Android back button, and the screens. Providers that
 * every screen shares live in main.tsx.
 */
export function App() {
  return (
    <TransitionRouter prepare={prepareRoute}>
      <AndroidBackButton />
      <RouteFocus />
      <RecoveryGate />
      <SharedLoopGate />
      <AppRoutes />
      <StaleBanner />
      <PaywallHost />
    </TransitionRouter>
  );
}
