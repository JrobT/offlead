/**
 * The address bar's query string as the page was opened, read once when the app
 * loads. The loops screen is a lazy chunk now, so by the time it is evaluated the
 * router has already moved on (and dropped the query); `app/routes.tsx` imports
 * this file up front so the dev-only `?state=` switch still sees the first load.
 */
export const bootSearch: string = typeof window === 'undefined' ? '' : window.location.search;
