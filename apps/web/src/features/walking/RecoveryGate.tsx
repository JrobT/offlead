import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { SUMMARY_PATH, WALKING_PATH } from './paths';

const SUMMARY_PREFIX = SUMMARY_PATH.slice(0, SUMMARY_PATH.indexOf(':'));

/**
 * Sends the walker to "Resume or save your walk?" when a walk is waiting:
 *
 * - on launch, after a reload or Android killed the app mid-walk (the app
 *   opens on Walk, not on the walking screen);
 * - on leaving the walking screen any way but finishing (Back mid-walk stops
 *   the recording, and the draft is still there).
 *
 * Renders nothing. The check is loaded on demand so Dexie stays out of the shell.
 */
export function RecoveryGate() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const previous = useRef<string | null>(null);
  useEffect(() => {
    const was = previous.current;
    previous.current = pathname;
    const onLaunch = was === null;
    const leftWalking =
      was === WALKING_PATH && pathname !== WALKING_PATH && !pathname.startsWith(SUMMARY_PREFIX);
    if ((!onLaunch && !leftWalking) || pathname === WALKING_PATH) return;
    void import('./draftWaiting')
      .then(({ draftWaiting }) => draftWaiting())
      .then((waiting) => {
        if (waiting) void navigate(WALKING_PATH, { replace: true });
      })
      .catch((error: unknown) => console.warn('[walking] could not check for a walk', error));
  }, [pathname, navigate]);
  return null;
}
