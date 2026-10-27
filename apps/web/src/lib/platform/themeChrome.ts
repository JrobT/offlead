// What the theme changes outside the page itself: the browser's `theme-color`
// (the address bar on Android Chrome) and, in the Android app, the status and
// navigation bar icons. The page paints under both bars (edge-to-edge), so
// their background is the page's; the icon colours are the part the system
// decides, and it only knows the device's theme, not a theme forced in
// Settings. Hence this module.
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import type { ThemeChoice } from '../settings';

const DARK_QUERY = '(prefers-color-scheme: dark)';

let current: ThemeChoice = 'system';
let watching = false;

function prefersDark(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(DARK_QUERY).matches;
}

/** 'system' resolved against the device. */
export function resolveTheme(theme: ThemeChoice): 'light' | 'dark' {
  if (theme === 'system') return prefersDark() ? 'dark' : 'light';
  return theme;
}

/**
 * Forced themes put the page background in every `theme-color` meta, since
 * the media attributes there only know the system theme. 'system' puts the
 * original values back. The colour is read from the live token (`--ol-bg`),
 * so this file holds no hex.
 */
export function syncThemeColourMeta(theme: ThemeChoice, doc: Document = document): void {
  const metas = doc.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  const bg = getComputedStyle(doc.documentElement).getPropertyValue('--ol-bg').trim();
  metas.forEach((meta) => {
    if (meta.dataset.original === undefined) meta.dataset.original = meta.content;
    meta.content = theme === 'system' || !bg ? meta.dataset.original : bg;
  });
}

async function syncSystemBars(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await SystemBars.setStyle({
      style: resolveTheme(current) === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
    });
  } catch {
    // Older shells without the plugin: the bars keep the device's own style.
  }
}

/** Call after the theme attribute is on <html>. */
export function syncThemeChrome(theme: ThemeChoice): void {
  current = theme;
  syncThemeColourMeta(theme);
  void syncSystemBars();
  if (!watching && typeof window.matchMedia === 'function') {
    watching = true;
    // The device switching between light and dark matters only while we follow it.
    window.matchMedia(DARK_QUERY).addEventListener('change', () => {
      if (current === 'system') void syncSystemBars();
    });
  }
}
