import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import {
  SHARED_LOOP_PATH,
  takeBootArrival,
  takeSharedLoopFromAddress,
  type SharedLoopArrival,
} from './sharedLoopBoot';

/**
 * Takes a friend's loop link to the shared-loop screen: the one the page was opened with, and
 * one pasted into the bar while the app is open (only the fragment changes, so the page does
 * not reload; the browser says `hashchange`). Renders nothing. The loop travels in router
 * state, which lives in the history entry on this phone, never in the address.
 */
export function SharedLoopGate() {
  const navigate = useNavigate();
  useEffect(() => {
    const open = (arrival: SharedLoopArrival | null) => {
      if (arrival) void navigate(SHARED_LOOP_PATH, { replace: true, state: { arrival } });
    };
    open(takeBootArrival());
    const onHashChange = () => open(takeSharedLoopFromAddress());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [navigate]);
  return null;
}
