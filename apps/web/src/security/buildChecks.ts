// Production build checks (security audit L-10).
//
// A build without VITE_API_BASE falls back to http://localhost:8787, and then
// the CSP has no https Worker origin: every call to the Worker would be
// blocked in production, or worse, the app would be shipped pointing at
// localhost. So a production `vite build` fails unless:
//
// 1. VITE_API_BASE is set and is an https URL (checked before bundling), and
// 2. the `dist/_headers` it wrote has that Worker's origin in the CSP
//    `connect-src` (checked after every plugin has written its files).
//
// Local and device builds that really do talk to a local Worker set
// OFFLEAD_LOCAL_BUILD=1 (scripts/device-rig.sh does). This file is
// separate from securityHeaders.ts, which builds the policy; this one only
// checks what that policy and the environment produced.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadEnv, type Plugin } from 'vite';

/** Set to 1 for a build that talks to a local Worker (device rig, local previews). */
export const LOCAL_BUILD_ENV = 'OFFLEAD_LOCAL_BUILD';

/**
 * The https origin of VITE_API_BASE, or why there isn't one. Only https
 * counts: http (even to a local host) and anything unparseable is a problem.
 */
export function apiBaseOrigin(raw: string | undefined): { origin: string } | { problem: string } {
  if (raw === undefined || raw.trim() === '') {
    return {
      problem:
        'VITE_API_BASE is not set, so the app would call http://localhost:8787 and the CSP would have no Worker origin. ' +
        'Set it to the https Worker URL (docs/runbook.md), or set OFFLEAD_LOCAL_BUILD=1 for a local build.',
    };
  }
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { problem: `VITE_API_BASE is not a URL: ${JSON.stringify(raw)}.` };
  }
  if (url.protocol !== 'https:') {
    return {
      problem: `VITE_API_BASE must be an https URL for a production build, got ${url.protocol}//${url.host}.`,
    };
  }
  return { origin: url.origin };
}

/** The sources in the CSP `connect-src` of a Pages `_headers` file; empty if there's none. */
export function connectSources(headersText: string): string[] {
  const line = headersText.split('\n').find((l) => /^\s*Content-Security-Policy:/i.test(l));
  if (!line) return [];
  const policy = line.slice(line.indexOf(':') + 1);
  const directive = policy
    .split(';')
    .map((d) => d.trim().split(/\s+/))
    .find((parts) => parts[0] === 'connect-src');
  return directive ? directive.slice(1) : [];
}

/** Why the built `_headers` doesn't let the app reach the Worker, or null if it does. */
export function connectSrcProblem(headersText: string, workerOrigin: string): string | null {
  const sources = connectSources(headersText);
  if (sources.length === 0) {
    return '_headers has no Content-Security-Policy connect-src directive.';
  }
  if (!sources.includes(workerOrigin)) {
    return `_headers connect-src does not contain the Worker origin ${workerOrigin} (it has: ${sources.join(' ')}).`;
  }
  return null;
}

/**
 * Fails a production build with a bad VITE_API_BASE, and a finished one whose
 * `_headers` doesn't allow connecting to the Worker. Skipped for
 * OFFLEAD_LOCAL_BUILD=1.
 */
export function productionBuildChecks(): Plugin {
  let workerOrigin: string | null = null;
  let outDir: string | null = null;
  let failed = false;
  return {
    name: 'offlead-production-build-checks',
    apply: 'build',
    configResolved(config) {
      if (process.env[LOCAL_BUILD_ENV] === '1') return;
      const env = loadEnv(
        config.mode,
        typeof config.envDir === 'string' ? config.envDir : config.root,
        'VITE_',
      );
      const result = apiBaseOrigin(env.VITE_API_BASE);
      if ('problem' in result) throw new Error(`Production build refused: ${result.problem}`);
      workerOrigin = result.origin;
    },
    writeBundle(options) {
      if (options.dir) outDir = options.dir;
    },
    async closeBundle() {
      // closeBundle also runs after a failed build; don't pile a second error on it.
      if (workerOrigin === null || outDir === null || failed) return;
      const headers = await readFile(join(outDir, '_headers'), 'utf8').catch(() => null);
      const problem =
        headers === null
          ? 'dist/_headers was not written.'
          : connectSrcProblem(headers, workerOrigin);
      if (problem) {
        failed = true;
        throw new Error(`Production build refused: ${problem}`);
      }
    },
  };
}
