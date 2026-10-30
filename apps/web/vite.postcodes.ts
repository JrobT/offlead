import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { LOCAL_BUILD_ENV } from './src/security/buildChecks';

/**
 * The postcode area files (`public/pc/<release>/<AREA>.json`), built by
 * `pnpm --filter @offlead/pipeline postcodes:build` and git-ignored. This
 * plugin tells the app which release is there and which areas it has
 * (`import.meta.env.VITE_POSTCODE_RELEASE` and `VITE_POSTCODE_AREAS`), so the
 * app fetches `/pc/<release>/<AREA>.json`, a path that never changes its
 * contents (cached for a year), and refuses an area we have no file for
 * without a request.
 *
 * A production build without the files fails: the deploy must run the
 * pipeline step first (scripts/build-web-release.sh). Local builds
 * (OFFLEAD_LOCAL_BUILD=1), the dev server and tests run without them; the app
 * then asks for `/pc/dev/<AREA>.json`, which e2e tests answer with fixtures.
 */
export interface PostcodeRelease {
  release: string;
  areas: string[];
}

/** The one release in `dir` (`public/pc`), or null when none is built. */
export function readPostcodeRelease(dir: string): PostcodeRelease | null {
  if (!existsSync(dir)) return null;
  const releases = readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(dir, d.name, 'index.json')))
    .map((d) => d.name);
  if (releases.length === 0) return null;
  if (releases.length > 1) {
    throw new Error(
      `${dir} has ${releases.length} postcode releases; rebuild it (postcodes:build)`,
    );
  }
  const index = JSON.parse(readFileSync(join(dir, releases[0]!, 'index.json'), 'utf8')) as {
    release?: unknown;
    areas?: unknown;
  };
  const areas = Array.isArray(index.areas) ? index.areas.filter((a) => typeof a === 'string') : [];
  if (index.release !== releases[0] || areas.length === 0) {
    throw new Error(`${dir}/${releases[0]}/index.json does not describe its folder`);
  }
  return { release: releases[0]!, areas };
}

export function postcodeData(): Plugin {
  return {
    name: 'offlead-postcode-data',
    config(_config, { command }) {
      // Unit tests never see a builder's local files, so they run the same everywhere.
      const found = process.env.VITEST
        ? null
        : readPostcodeRelease(join(import.meta.dirname, 'public/pc'));
      if (!found && command === 'build' && process.env[LOCAL_BUILD_ENV] !== '1') {
        throw new Error(
          'Production build refused: no postcode files in public/pc. Run `pnpm --filter @offlead/pipeline postcodes:build` first (docs/runbook.md, "Postcode data"), or set OFFLEAD_LOCAL_BUILD=1 for a local build.',
        );
      }
      return {
        define: {
          'import.meta.env.VITE_POSTCODE_RELEASE': JSON.stringify(found?.release ?? 'dev'),
          'import.meta.env.VITE_POSTCODE_AREAS': JSON.stringify(found?.areas.join(',') ?? ''),
        },
      };
    },
  };
}
