import { BrowserRouter } from 'react-router';
import { SharedLoopGate } from '../features/share/SharedLoopGate';
import { RecoveryGate } from '../features/walking/RecoveryGate';
import { AndroidBackButton } from './AndroidBackButton';
import { StaleBanner } from './StaleBanner';
import { RouteFocus } from './RouteFocus';
import { AppRoutes } from './routes';

/** Router, the Android back button, and the screens. Providers that every screen shares live in main.tsx. */
export function App() {
  return (
    <BrowserRouter>
      <AndroidBackButton />
      <RouteFocus />
      <RecoveryGate />
      <SharedLoopGate />
      <AppRoutes />
      <StaleBanner />
    </BrowserRouter>
  );
}
