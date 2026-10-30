import { useCallback } from 'react';
import { useNavigate } from 'react-router';
import { INTRO_PATH } from '../features/walk/intro';

export type BackAction = 'minimize' | 'back' | 'home';

/**
 * What the Android back button does. On the root tab (Walk) it sends the app
 * to the background, like the home button, rather than closing it: a walk
 * being recorded must survive a stray back press, and the app comes back on
 * Walk without a cold start. Anywhere else it steps back through history; with
 * no earlier entry (tabs replace each other, and a deep link has none) it goes
 * to Walk instead of leaving.
 */
export function backAction(pathname: string, historyIndex: number): BackAction {
  // The first-run intro stands in for Walk until it is done (SPEC J1 step 1).
  if (pathname === '/' || pathname === INTRO_PATH) return 'minimize';
  return historyIndex > 0 ? 'back' : 'home';
}

/** React Router counts entries in history.state.idx; 0 is the first one. */
export function currentHistoryIndex(): number {
  const state: unknown = window.history.state;
  if (typeof state === 'object' && state !== null && 'idx' in state) {
    const idx = (state as { idx: unknown }).idx;
    if (typeof idx === 'number') return idx;
  }
  return 0;
}

/** Same rule as the Android button, for an on-screen Back control. */
export function useGoBack(): () => void {
  const navigate = useNavigate();
  return useCallback(() => {
    if (currentHistoryIndex() > 0) navigate(-1);
    else navigate('/', { replace: true });
  }, [navigate]);
}
