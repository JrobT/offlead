import { useCallback } from 'react';
import { useNavigate } from 'react-router';

export type BackAction = 'exit' | 'back' | 'home';

/**
 * What the Android back button does. On the root tab (Walk) it leaves the
 * app. Anywhere else it steps back through history; if there is no earlier
 * entry (a deep link opened this screen) it goes to Walk instead of leaving.
 */
export function backAction(pathname: string, historyIndex: number): BackAction {
  if (pathname === '/') return 'exit';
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
