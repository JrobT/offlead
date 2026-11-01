/** Brand page configuration. */
export const PLAY_URL =
  'https://play.google.com/store/apps/details?id=app.offlead&referrer=utm_source%3Dsite';
export const PLAY_LIVE = false;

/**
 * Google's official "Get it on Google Play" badge, saved from Google's badge generator
 * (play.google.com/intl/en_us/badges) into `assets/`, e.g. './assets/google-play-badge.svg'.
 * It is shown unmodified, with its clear space, once PLAY_LIVE is true. While this is null the
 * buttons show a plain text link, so the page works without the artwork.
 */
export const PLAY_BADGE_SRC: string | null = null;

/**
 * The living map in the hero and the final call (DESIGN section 10). Off: the poster stays and
 * nothing else loads. The page is complete without it.
 */
export const MAP_ENABLED = true;
