import { useCallback } from 'react';
import { useNavigate } from 'react-router';
import { INTRO_PATH } from '../features/walk/intro';
import { navigateAs } from './navTransition';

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

/**
 * Back closes an open dialog before it moves the screen: the dialogs (Send this loop, the Unlock,
 * the confirmations) are React Aria modals, which close on Escape when they can be dismissed. One
 * that can't just stays, and Back does nothing. Returns whether a dialog was open.
 */
export function closeTopDialog(doc: Document = document): boolean {
  const dialogs = doc.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]');
  const top = dialogs[dialogs.length - 1];
  if (!top) return false;
  const target = top.contains(doc.activeElement) ? (doc.activeElement as HTMLElement) : top;
  target.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      bubbles: true,
      cancelable: true,
    }),
  );
  return true;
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

/**
 * Same rule as the Android button, for an on-screen Back control. Going to Walk in place of an
 * earlier entry still plays as Back (the screen comes in from the left, M1).
 */
export function useGoBack(): () => void {
  const navigate = useNavigate();
  return useCallback(() => {
    if (currentHistoryIndex() > 0) void navigate(-1);
    else navigateAs('back', () => void navigate('/', { replace: true }));
  }, [navigate]);
}
