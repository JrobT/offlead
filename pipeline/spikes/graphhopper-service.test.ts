// Drift guards for services/graphhopper (T3b): the packaging must keep agreeing
// with the router spike's setup script and the pipeline's region list, and its
// private-endpoint config must keep the privacy properties documented in its README.
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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

  it('exports every area as GeoJSON lines, which the areas tool streams and builds a cell at a time', () => {
    // A whole UK file read as one JSON tree ran out of an 8 GB heap, and one union of
    // all the UK's green parts ran for over an hour (docs/evidence/GH-WEEKLY).
    for (const [name, script] of [
      ['build-graph.sh', build],
      ['router-setup.sh', setup],
    ] as const) {
      const exports = script.replace(/\\\n\s*/g, ' ').match(/osmium export [^\n]+/g) ?? [];
      expect(exports, name).toHaveLength(4);
      for (const e of exports) {
        expect(e, name).toContain('-f geojsonseq');
        expect(e, name).toContain('print_record_separator=false');
      }
    }
    const areas = read('pipeline/spikes/graphhopper/areas.java');
    expect(areas).toContain('forEachFeature');
    expect(areas).not.toMatch(/readTree\(new File/);
    expect(areas).toMatch(/Geometry simple = tiles\(parts, factory, /);
    expect(areas).not.toContain('UnaryUnionOp');
  });

  it('stores the areas as encoded values at import and never loads them in the server', () => {
    // GraphHopper 11.1 rebuilds every custom area for each request: 27 s per UK
    // round trip (docs/evidence/GH-WEEKLY). The Offlead import sets offlead_<area>
    // once instead (docs/evidence/GH-EV).
    const config = service('config.yml');
    const model = service('models/foot-green-tuned.json');
    const used = new Set(model.match(/\bofflead_[a-z]+/g));
    expect([...used].sort()).toEqual([
      'offlead_busy',
      'offlead_green',
      'offlead_residential',
      'offlead_water',
    ]);
    const evs = /^\s*graph\.encoded_values: (.+)$/m.exec(config)?.[1]?.split(/,\s*/) ?? [];
    for (const ev of used) expect(evs, ev).toContain(ev);
    expect(model).not.toMatch(/\bin_[a-z]/);
    expect(config).toMatch(/^\s*offlead\.areas\.directory: /m);
    expect(config).not.toMatch(/^\s*custom_areas\.directory:/m);
    // The build imports with OffleadImport (compiled in the image, or from source on a host)
    // and hands it the areas; neither the smoke server nor the live one gets them.
    expect(build).toContain('OffleadImport import config.yml');
    expect(build).toContain('-Ddw.graphhopper.offlead.areas.directory="$A"');
    expect(dockerfile).toMatch(
      /javac -cp graphhopper-web\.jar -d import-classes .*OffleadImport\.java/,
    );
    for (const [name, script] of [
      ['build-graph.sh', build],
      ['serve.sh', service('serve.sh')],
    ] as const)
      expect(script, name).not.toContain('custom_areas');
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

// deploy/update.sh against a fake `docker` that records what it was asked to do.
describe('services/graphhopper weekly update (deploy/update.sh)', () => {
  const fakeDocker = `#!/usr/bin/env bash
state=$FAKE_DIR/state
case "$1 $2" in
  'compose ps')
    if [[ $3 == -aq ]]; then [[ $(cat "$state") == absent ]] || echo cid
    else [[ $(cat "$state") == running ]] && echo cid; fi ;;
  'compose stop') echo stopped >"$state"; echo stop >>"$FAKE_DIR/calls" ;;
  'compose start' | 'compose restart') echo running >"$state"; echo "$2" >>"$FAKE_DIR/calls" ;;
  'compose up') echo running >"$state"; echo "\${*:2}" >>"$FAKE_DIR/calls" ;;
  'compose run')
    echo "run server=$(cat "$state") limit=$GH_MEM_LIMIT \${*: -1}" >>"$FAKE_DIR/calls"
    [[ \${*: -1} == --rollback ]] || exit "\${FAKE_BUILD_RC:-0}" ;;
  'inspect -f') [[ $(cat "$state") == running ]] && echo "\${FAKE_HEALTH:-healthy}" ;;
esac
exit 0
`;
  // The production box: 23 GB usable, the pre-touched live server, the build's heaps.
  const box = [
    'GH_DOMAIN=gh.example.com',
    'GRAPHHOPPER_TOKEN=abc',
    'GH_JAVA_OPTS=-Xmx10g -Xms6g -XX:+AlwaysPreTouch -XX:+ExitOnOutOfMemoryError',
    'GH_MEM_LIMIT=14g',
    'GH_BUILD_MEM_LIMIT="21g"   # quoted, with a comment',
    'IMPORT_XMX=16g',
    'AREAS_XMX=12g # a comment',
  ];

  function update(env: string[], vars: Record<string, string> = {}, server = 'running') {
    const dir = mkdtempSync(join(tmpdir(), 'gh-update-'));
    mkdirSync(join(dir, 'bin'));
    writeFileSync(join(dir, 'bin', 'docker'), fakeDocker);
    chmodSync(join(dir, 'bin', 'docker'), 0o755);
    copyFileSync(resolve(root, 'services/graphhopper/deploy/update.sh'), join(dir, 'update.sh'));
    writeFileSync(join(dir, '.env'), `${env.join('\n')}\n`);
    writeFileSync(join(dir, 'state'), `${server}\n`);
    writeFileSync(join(dir, 'calls'), '');
    const r = spawnSync('bash', [join(dir, 'update.sh')], {
      encoding: 'utf8',
      env: {
        PATH: `${join(dir, 'bin')}:${process.env.PATH ?? ''}`,
        FAKE_DIR: dir,
        HOST_MEM: '23g',
        HEALTH_TIMEOUT: '0',
        ...vars,
      },
    });
    const calls = readFileSync(join(dir, 'calls'), 'utf8').split('\n').filter(Boolean);
    const state = readFileSync(join(dir, 'state'), 'utf8').trim();
    rmSync(dir, { recursive: true, force: true });
    return { status: r.status, out: `${r.stdout}${r.stderr}`, calls, state };
  }

  // After a build the server is a new container from the current image, never a
  // restart of the old one: an older image cannot read a newer graph (docs/evidence/GH-EV).
  const recreate = 'up -d --force-recreate graphhopper';

  it('stops the live server when it and the build do not fit, builds with the build limit, starts it again', () => {
    const r = update(box);
    expect(r.out).toContain('stopping GraphHopper for the build');
    expect(r.calls).toEqual(['stop', 'run server=stopped limit=21g build-graph', recreate]);
    expect(r.state).toBe('running');
    expect(r.status).toBe(0);
  });

  it('starts the server again on the old graph when the build fails', () => {
    const r = update(box, { FAKE_BUILD_RC: '1' });
    expect(r.calls).toEqual(['stop', 'run server=stopped limit=21g build-graph', 'start']);
    expect(r.state).toBe('running');
    expect(r.out).toContain('the build failed');
    expect(r.status).not.toBe(0);
  });

  it('rolls back when the new graph is not healthy', () => {
    const r = update(box, { FAKE_HEALTH: 'unhealthy' });
    // The rollback container gets the server's limit from .env (compose reads it).
    expect(r.calls).toEqual([
      'stop',
      'run server=stopped limit=21g build-graph',
      recreate,
      'run server=running limit= --rollback',
      recreate,
    ]);
    expect(r.status).not.toBe(0);
  });

  it('keeps the server up when both fit, or when told to', () => {
    const fits = update(box, { HOST_MEM: '48g' });
    expect(fits.calls).toEqual(['run server=running limit=21g build-graph', recreate]);
    expect(fits.status).toBe(0);
    const told = update([...box, 'BUILD_STOPS_SERVER=0']);
    expect(told.calls[0]).toBe('run server=running limit=21g build-graph');
    expect(told.out).toContain('WARNING');
    const always = update([...box, 'BUILD_STOPS_SERVER=1'], { HOST_MEM: '48g' });
    expect(always.calls[0]).toBe('stop');
  });

  it('builds the first graph with the build limit and then creates the server', () => {
    const r = update(box, {}, 'absent');
    expect(r.calls).toEqual(['run server=absent limit=21g build-graph', recreate]);
    expect(r.state).toBe('running');
    expect(r.status).toBe(0);
  });

  it('refuses, before stopping anything, a heap that does not fit in the build limit', () => {
    const r = update([...box, 'AREAS_XMX=21g']);
    expect(r.calls).toEqual([]);
    expect(r.out).toContain('AREAS_XMX=21g does not fit');
    expect(r.status).not.toBe(0);
  });

  it('documents every setting it reads in deploy.env.example', () => {
    const script = service('deploy/update.sh');
    const example = service('deploy/deploy.env.example');
    const keys = new Set([...script.matchAll(/setting ([A-Z_]+)/g)].map((m) => m[1] as string));
    expect(keys.size).toBeGreaterThanOrEqual(8);
    for (const key of keys) expect(example, key).toMatch(new RegExp(`^#? ?${key}=`, 'm'));
    const compose = service('deploy/docker-compose.yml');
    for (const key of ['IMPORT_XMX', 'AREAS_XMX'])
      expect(compose).toContain(`${key}: \${${key}:-}`);
  });
});

// build-graph.sh's lock, up to the point where it needs Java (absent here on purpose).
describe('services/graphhopper build lock', () => {
  const hasFlock = spawnSync('bash', ['-c', 'command -v flock']).status === 0;

  function buildGraph(data: string) {
    const r = spawnSync('bash', [resolve(root, 'services/graphhopper/build-graph.sh')], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '', DATA_DIR: data, JAVA_HOME: join(data, 'no-java') },
    });
    return `${r.stdout}${r.stderr}`;
  }

  it('is not held by a build that a container stop killed (every container build is pid 1)', () => {
    const data = mkdtempSync(join(tmpdir(), 'gh-lock-'));
    mkdirSync(join(data, '.build.lock'));
    // What a killed container build leaves: its pid (1), from another container.
    writeFileSync(join(data, '.build.lock', 'pid'), '1 4f2c9e1a7b3d\n');
    const out = buildGraph(data);
    rmSync(data, { recursive: true, force: true });
    expect(out).not.toContain('another build is running');
    expect(out).toContain('no Java'); // got past the lock
  });

  it('refuses while another build really runs', async () => {
    const data = mkdtempSync(join(tmpdir(), 'gh-lock-'));
    let holder;
    if (hasFlock) {
      // Linux (CI, the image): a live process holds the flock.
      holder = spawn('flock', [join(data, '.build.flock'), 'sleep', '30']);
      await new Promise((done) => setTimeout(done, 300));
    } else {
      // macOS without flock: a live pid on this host.
      const host = spawnSync('hostname', { encoding: 'utf8' }).stdout.trim();
      holder = spawn('sleep', ['30']);
      mkdirSync(join(data, '.build.lock'));
      writeFileSync(join(data, '.build.lock', 'pid'), `${holder.pid} ${host}\n`);
    }
    const out = buildGraph(data);
    holder.kill();
    rmSync(data, { recursive: true, force: true });
    expect(out).toContain('another build is running');
  });
});
