import { encodePostcodeShard, type PostcodeShard } from '@offlead/core';
import type { Page, Route } from '@playwright/test';

/**
 * The postcode area files the app fetches from our own site, `/pc/<release>/<AREA>.json`
 * (startPointApi.ts). e2e runs on the dev server without built data, so the release is
 * "dev"; the pattern takes any release, so it also works where a builder has built them.
 */
export const POSTCODE_FILES = '**/pc/*/*.json';

/** A public landmark postcode (Buckingham Palace), never a personal one. */
export const POSTCODE_POINT = { lat: 51.501, lng: -0.1416 };

/** A tiny SW file holding the landmark. */
export const SW_FIXTURE: PostcodeShard = encodePostcodeShard('SW', [
  { postcode: 'SW1A 1AA', ...POSTCODE_POINT },
]);

/** Serves the given area files and 404s every other area. */
export async function routePostcodeFiles(
  page: Page,
  files: Record<string, PostcodeShard> = { SW: SW_FIXTURE },
): Promise<void> {
  await page.route(POSTCODE_FILES, (route: Route) => {
    const area = /\/([A-Z]{1,2})\.json$/.exec(new URL(route.request().url()).pathname)?.[1];
    const file = area ? files[area] : undefined;
    return route.fulfill(
      file
        ? { status: 200, contentType: 'application/json', body: JSON.stringify(file) }
        : { status: 404, contentType: 'text/plain', body: 'Not found' },
    );
  });
}
