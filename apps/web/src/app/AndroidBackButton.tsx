import { Capacitor } from '@capacitor/core';
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { backAction, closeTopDialog, currentHistoryIndex } from './back';
import { navigateAs } from './navTransition';

/**
 * Wires the Android hardware/gesture back button to the router (see
 * backAction). Renders nothing, and does nothing on the web. @capacitor/app
 * is imported only on a device, so it stays out of the web bundle.
 */
export function AndroidBackButton() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const latest = useRef({ navigate, pathname });
  useEffect(() => {
    latest.current = { navigate, pathname };
  });

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let disposed = false;
    let remove: (() => Promise<void>) | undefined;
    void import('@capacitor/app').then(async ({ App }) => {
      const handle = await App.addListener('backButton', () => {
        if (closeTopDialog()) return;
        const { navigate: go, pathname: here } = latest.current;
        const action = backAction(here, currentHistoryIndex());
        if (action === 'minimize') void App.minimizeApp();
        else if (action === 'back') void go(-1);
        else navigateAs('back', () => void go('/', { replace: true }));
      });
      if (disposed) void handle.remove();
      else remove = () => handle.remove();
    });
    return () => {
      disposed = true;
      void remove?.();
    };
  }, []);

  return null;
}
