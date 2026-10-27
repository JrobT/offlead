import { BrowserRouter } from 'react-router';
import { AndroidBackButton } from './AndroidBackButton';
import { AppRoutes } from './routes';

/** Router, the Android back button, and the screens. Providers that every screen shares live in main.tsx. */
export function App() {
  return (
    <BrowserRouter>
      <AndroidBackButton />
      <AppRoutes />
    </BrowserRouter>
  );
}
