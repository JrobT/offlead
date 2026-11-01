/**
 * Shared-loop banner. When the page is opened with a hash starting `#/loop=` (the website is never
 * the app), show a banner at the top of the page: "Someone sent you a loop". Its Play button is a
 * `[data-play]` slot, so shell.ts handles the "Coming soon" state and the live link.
 */

/** What starts a loop link's fragment (the app's sharedLoopBoot.ts uses the same). */
const LOOP_FRAGMENT_PREFIX = '#/loop=';

export function initLoopBanner(): void {
  const banner = document.getElementById('loop-banner');
  if (!banner) return;
  const show = window.location.hash.startsWith(LOOP_FRAGMENT_PREFIX);
  banner.hidden = !show;
  document.documentElement.classList.toggle('has-banner', show);
}
