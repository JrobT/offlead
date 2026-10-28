// Drift guards for services/graphhopper (T3b): the packaging must keep agreeing
// with the router spike's setup script and the pipeline's region list, and its
// private-endpoint config must keep the privacy properties documented in its README.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');
const service = (file: string) => read(`services/graphhopper/${file}`);

const jarEnv = service('jar.env');
const dockerfile = service('Dockerfile');
const build = service('build-graph.sh');
const setup = read('pipeline/spikes/router-setup.sh');

describe('services/graphhopper packaging', () => {
  it('pins the same GraphHopper jar (version and SHA-256) as router-setup.sh', () => {
    const sha = /^GH_SHA256=([0-9a-f]{64})$/m.exec(jarEnv)?.[1];
    expect(sha).toBeDefined();
    expect(setup).toContain(`GH_SHA=${sha}`);
    const version = /^GH_VERSION=(\S+)$/m.exec(jarEnv)?.[1];
    expect(setup).toContain(`graphhopper-web-${version}.jar`);
    expect(service('config.yml')).toContain('GraphHopper 11.1'); // the config is written for this version
    expect(version).toBe('11.1');
  });

  it('downloads the jar over https from the GraphHopper release and checks it', () => {
    expect(jarEnv).toMatch(
      /^GH_JAR_URL=https:\/\/github\.com\/graphhopper\/graphhopper\/releases\/download\//m,
    );
    expect(dockerfile).toContain('sha256sum -c');
    expect(service('common.sh')).toContain('sha256 mismatch');
  });

  it('builds the UK from the same extract URL as pipeline/regions.json, md5-checked', () => {
    const regions = JSON.parse(read('pipeline/regions.json')) as { gb: { pbf: string } };
    expect(build).toContain(`GH_EXTRACT_URL:-${regions.gb.pbf}`);
    expect(build).toContain('md5 mismatch');
  });

  it('uses the same osmium filters for the four areas as router-setup.sh', () => {
    const filters = build.match(/\b[aw]\/[a-z]+=[a-z_,]+/g) ?? [];
    expect(filters.length).toBeGreaterThanOrEqual(8);
    for (const f of new Set(filters)) expect(setup, f).toContain(f);
  });

  it('sends the Docker build only what the Dockerfile copies', () => {
    const ignore = service('Dockerfile.dockerignore');
    const copied = [...dockerfile.matchAll(/^COPY (?!--from)(.+)$/gm)]
      .flatMap((m) => (m[1] ?? '').replace(/\\\s*$/, '').split(/\s+/))
      .filter((p) => p.includes('/') && !p.startsWith('./'))
      // `COPY a b ./` continues over lines: re-read the continuation lines.
      .concat([...dockerfile.matchAll(/^\s+(services\/\S+)/gm)].map((m) => m[1] as string));
    expect(copied.length).toBeGreaterThan(5);
    for (const path of new Set(copied)) {
      const pattern = path.endsWith('/models') ? 'services/graphhopper/models/*.json' : path;
      expect(ignore, path).toContain(`!${pattern}`);
    }
    expect(ignore.split('\n')).toContain('**');
  });

  it('has shell scripts that parse', () => {
    for (const file of [
      'common.sh',
      'serve.sh',
      'build-graph.sh',
      'entrypoint.sh',
      'check-endpoint.sh',
      'deploy/update.sh',
    ]) {
      const r = spawnSync('bash', ['-n', resolve(root, 'services/graphhopper', file)]);
      expect(r.status, `${file}: ${r.stderr}`).toBe(0);
    }
  });

  it('ships the image with a non-root user, a health check, and the server as the default command', () => {
    expect(dockerfile).toMatch(/^USER gh$/m);
    expect(dockerfile).toMatch(/^HEALTHCHECK /m);
    expect(dockerfile).toMatch(/^CMD \["serve"\]$/m);
  });
});

describe('services/graphhopper private endpoint', () => {
  const caddy = service('deploy/Caddyfile');
  const compose = service('deploy/docker-compose.yml');

  it('answers /route only to the bearer token, and nothing else but /health', () => {
    expect(caddy).toContain('header Authorization "Bearer {$GRAPHHOPPER_TOKEN}"');
    expect(caddy).toContain('not header Authorization "Bearer {$GRAPHHOPPER_TOKEN}"');
    expect(caddy).toContain('respond "unauthorized" 401');
    expect(caddy).toContain('respond "not found" 404');
    expect(caddy).toContain('header_up -Authorization');
  });

  it('keeps no access log (it would hold every request)', () => {
    const directives = caddy
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    expect(directives.filter((l) => /^log\b/.test(l))).toEqual([]);
  });

  it('publishes only the proxy: GraphHopper has no ports, and the token is required', () => {
    const gh = compose.slice(compose.indexOf('  graphhopper:'), compose.indexOf('  caddy:'));
    expect(gh).not.toMatch(/^\s+ports:/m);
    expect(compose).toContain('GRAPHHOPPER_TOKEN: ${GRAPHHOPPER_TOKEN:?');
  });

  it('keeps the config privacy settings the README promises', () => {
    const config = service('config.yml');
    expect(config).toMatch(/com\.graphhopper\.resources: WARN/);
    expect(config).toMatch(/com\.graphhopper\.http: WARN/);
    expect(config).toMatch(/request_log:\s*\n\s*appenders: \[\]/);
  });
});
