import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { SHARED_LOOP_PATH, takeBootPayload, takeLoopPayloadFromAddress } from './sharedLoopBoot';

/**
 * Takes a friend's loop link to the shared-loop screen: the one the page was opened with, and
 * one pasted into the bar while the app is open (only the fragment changes, so the page does
 * not reload; the browser says `hashchange`). Renders nothing. The link's payload travels in
 * router state, which lives in the history entry on this phone, never in the address; the
 * screen decodes it.
 */
export function SharedLoopGate() {
  const navigate = useNavigate();
  useEffect(() => {
    const open = (loopPayload: string | null) => {
      if (loopPayload !== null) {
        void navigate(SHARED_LOOP_PATH, { replace: true, state: { loopPayload } });
      }
    };
    open(takeBootPayload());
    const onHashChange = () => open(takeLoopPayloadFromAddress());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [navigate]);
  return null;
}
