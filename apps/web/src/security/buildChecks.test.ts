// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ResolvedConfig } from 'vite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  LOCAL_BUILD_ENV,
  apiBaseOrigin,
  connectSources,
  connectSrcProblem,
  productionBuildChecks,
} from './buildChecks';
import { pagesHeaders } from './securityHeaders';

const WORKER = 'https://offlead-worker.example.workers.dev';

describe('apiBaseOrigin', () => {
  it('accepts an https URL and returns its origin', () => {
    expect(apiBaseOrigin(`${WORKER}/`)).toEqual({ origin: WORKER });
  });

  it('refuses a missing or blank VITE_API_BASE', () => {
    for (const raw of [undefined, '', '   ']) {
      expect(apiBaseOrigin(raw)).toMatchObject({ problem: expect.stringContaining('not set') });
    }
  });

  it('refuses http, even to a local host, and anything that is not a URL', () => {
    for (const raw of ['http://localhost:8787', 'http://worker.example.com', 'ftp://x.example']) {
      expect(apiBaseOrigin(raw)).toMatchObject({ problem: expect.stringContaining('https') });
    }
    expect(apiBaseOrigin('worker.example.com')).toMatchObject({
      problem: expect.stringContaining('not a URL'),
    });
  });
});

describe('connectSrcProblem', () => {
  const built = (apiBase: string | undefined) => pagesHeaders({ apiBase, scriptHashes: [] });

  it('passes when the Worker origin is in connect-src', () => {
    expect(connectSources(built(WORKER))).toContain(WORKER);
    expect(connectSrcProblem(built(WORKER), WORKER)).toBeNull();
  });

  it('fails when the build fell back to the local Worker, which is the L-10 case', () => {
    const problem = connectSrcProblem(built(undefined), WORKER);
    expect(problem).toContain(WORKER);
    expect(problem).toContain('http://localhost:8787');
  });

  it('does not match a different origin that merely starts the same', () => {
    expect(connectSrcProblem(built(`${WORKER}.evil.example`), WORKER)).not.toBeNull();
  });

  it('fails when there is no policy at all', () => {
    expect(connectSources('/*\n  X-Frame-Options: DENY\n')).toEqual([]);
    expect(connectSrcProblem('/*\n  X-Frame-Options: DENY\n', WORKER)).toContain(
      'no Content-Security-Policy',
    );
  });
});

describe('productionBuildChecks plugin', () => {
  let dir: string;
  const saved = process.env[LOCAL_BUILD_ENV];
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'offlead-build-checks-'));
    delete process.env[LOCAL_BUILD_ENV];
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    if (saved === undefined) delete process.env[LOCAL_BUILD_ENV];
    else process.env[LOCAL_BUILD_ENV] = saved;
  });

  /** An envDir with a .env.production, so loadEnv reads it as `vite build` would. */
  async function resolveWith(plugin: ReturnType<typeof productionBuildChecks>, env: string) {
    await writeFile(join(dir, '.env.production'), env);
    const config = { mode: 'production', envDir: dir, root: dir } as unknown as ResolvedConfig;
    const hook = plugin.configResolved as (config: ResolvedConfig) => void;
    hook.call({} as never, config);
  }
  const writeBundle = (plugin: ReturnType<typeof productionBuildChecks>) =>
    (plugin.writeBundle as unknown as (o: { dir: string }) => void).call({} as never, { dir });
  const closeBundle = (plugin: ReturnType<typeof productionBuildChecks>) =>
    (plugin.closeBundle as unknown as () => Promise<void>).call({} as never);

  it('refuses to start a production build with no VITE_API_BASE', async () => {
    delete process.env.VITE_API_BASE;
    await expect(resolveWith(productionBuildChecks(), '')).rejects.toThrow(
      /VITE_API_BASE is not set/,
    );
  });

  it('refuses a plain http VITE_API_BASE', async () => {
    delete process.env.VITE_API_BASE;
    await expect(
      resolveWith(productionBuildChecks(), 'VITE_API_BASE=http://localhost:8787\n'),
    ).rejects.toThrow(/must be an https URL/);
  });

  it('lets OFFLEAD_LOCAL_BUILD=1 through (device rig, local previews)', async () => {
    delete process.env.VITE_API_BASE;
    process.env[LOCAL_BUILD_ENV] = '1';
    const plugin = productionBuildChecks();
    await resolveWith(plugin, 'VITE_API_BASE=http://localhost:8787\n');
    writeBundle(plugin);
    await expect(closeBundle(plugin)).resolves.toBeUndefined();
  });

  it('passes a build whose _headers has the Worker origin, and fails one whose does not', async () => {
    delete process.env.VITE_API_BASE;
    const good = productionBuildChecks();
    await resolveWith(good, `VITE_API_BASE=${WORKER}\n`);
    writeBundle(good);
    await writeFile(join(dir, '_headers'), pagesHeaders({ apiBase: WORKER, scriptHashes: [] }));
    await expect(closeBundle(good)).resolves.toBeUndefined();

    const bad = productionBuildChecks();
    await resolveWith(bad, `VITE_API_BASE=${WORKER}\n`);
    writeBundle(bad);
    await writeFile(join(dir, '_headers'), pagesHeaders({ apiBase: undefined, scriptHashes: [] }));
    await expect(closeBundle(bad)).rejects.toThrow(/connect-src does not contain/);
  });

  it('fails a build that wrote no _headers at all', async () => {
    delete process.env.VITE_API_BASE;
    const plugin = productionBuildChecks();
    await resolveWith(plugin, `VITE_API_BASE=${WORKER}\n`);
    writeBundle(plugin);
    await expect(closeBundle(plugin)).rejects.toThrow(/_headers was not written/);
  });
});
