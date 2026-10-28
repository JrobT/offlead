import { BrowserRouter } from 'react-router';
import { RecoveryGate } from '../features/walking/RecoveryGate';
import { AndroidBackButton } from './AndroidBackButton';
import { RouteFocus } from './RouteFocus';
import { AppRoutes } from './routes';

/** Router, the Android back button, and the screens. Providers that every screen shares live in main.tsx. */
export function App() {
  return (
    <BrowserRouter>
      <AndroidBackButton />
      <RouteFocus />
      <RecoveryGate />
      <AppRoutes />
    </BrowserRouter>
  );
}
