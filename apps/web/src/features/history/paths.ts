/** One finished walk: its route, stats, "Walk this loop again" and delete. */
export const WALK_DETAIL_PATH = '/walks/:walkId';
export const walkDetailPath = (walkId: string) => `/walks/${encodeURIComponent(walkId)}`;
