/** Brand page configuration. */
import playBadgeUrl from '../assets/google-play-badge.png';

export const PLAY_URL =
  'https://play.google.com/store/apps/details?id=app.offlead&referrer=utm_source%3Dsite';
/** Live on Google Play (UK) since 2026-11-19. */
export const PLAY_LIVE = true;

/**
 * Google's official "Get it on Google Play" badge (English), unmodified, from Google's badge page
 * (play.google.com/intl/en_gb/badges/static/images/badges/en_badge_web_generic.png, 646 x 250,
 * saved 2026-11-19). The PNG carries its own clear space, so it gets no extra padding. Shown once
 * PLAY_LIVE is true; with null the buttons show a plain text link instead.
 */
export const PLAY_BADGE_SRC: string | null = playBadgeUrl;

/**
 * The living map in the hero and the final call (DESIGN section 10). Off: the poster stays and
 * nothing else loads. The page is complete without it.
 */
export const MAP_ENABLED = true;
