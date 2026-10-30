// Drift guards for services/graphhopper (T3b): the packaging must keep agreeing
// with the router spike's setup script and the pipeline's region list, and its
// private-endpoint config must keep the privacy properties documented in its README.
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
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

  // T39's two areas (livestock, and meeting points for the quiet option) are the service's own:
  // the router spike never had them.
  const T39_FILTERS = [
    'a/landuse=farmland',
    'a/meadow=pasture',
    'a/leisure=dog_park,playground',
    'a/amenity=school',
  ];

  it('uses the same osmium filters for the four routing areas as router-setup.sh', () => {
    const filters = build.match(/\b[aw]\/[a-z]+=[a-z_,]+/g) ?? [];
    expect(filters.length).toBeGreaterThanOrEqual(8);
    for (const f of new Set(filters)) if (!T39_FILTERS.includes(f)) expect(setup, f).toContain(f);
  });

  it('builds the livestock and meeting-point areas from farmland, pasture, dog parks, playgrounds and schools', () => {
    for (const f of T39_FILTERS) expect(build, f).toContain(f);
    // Playgrounds and schools mapped as points count too (the areas tool draws a 25 m circle).
    expect(build).toContain('n/leisure=dog_park,playground n/amenity=school');
    expect(build).toContain('"$A/livestock.geojson"');
    expect(build).toContain('"$A/meet.geojson"');
    const config = service('config.yml');
    expect(config).toMatch(/offlead_livestock, offlead_meet, offlead_lit, offlead_unlit\n/);
  });

  it('exports every area as GeoJSON lines, which the areas tool streams and builds a cell at a time', () => {
    // A whole UK file read as one JSON tree ran out of an 8 GB heap, and one union of
    // all the UK's green parts ran for over an hour (docs/evidence/GH-WEEKLY).
    for (const [name, script, areas] of [
      ['build-graph.sh', build, 6],
      ['router-setup.sh', setup, 4],
    ] as const) {
      const exports = script.replace(/\\\n\s*/g, ' ').match(/osmium export [^\n]+/g) ?? [];
      expect(exports, name).toHaveLength(areas);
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
      .concat(
        [...dockerfile.matchAll(/^\s+(services\/.+?)\s*\\?$/gm)]
          .flatMap((m) => (m[1] ?? '').split(/\s+/))
          .filter((p) => p.startsWith('services/')),
      );
    expect(copied).toContain('services/graphhopper/releases.sh');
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
      'releases.sh',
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

// deploy/update.sh against a fake `docker`: one compose service, its container, the
// images (each with the code fingerprint it was built from) and the /data volume. The
// real build-graph.sh runs --mark-good and --rollback on that volume, as a container of
// the image would; a build is faked with the same release functions (releases.sh).
describe('services/graphhopper weekly update (deploy/update.sh)', () => {
  const fakeDocker = `#!/usr/bin/env bash
set -uo pipefail
F=$FAKE_DIR
svc=$GH_SERVICE
state=$(cat "$F/state")
log() { echo "$*" >>"$F/calls"; }
fp_of() { cat "$F/images/$1"; }
# build-graph.sh as a container of image $1 runs it (its fingerprint is the image's).
in_image() { local img=$1; shift; DATA_DIR=$F/data GH_FINGERPRINT=$(fp_of "$img") bash "$svc/build-graph.sh" "$@"; }
fake_build() {
  [[ \${FAKE_BUILD_RC:-0} == 0 ]] || exit "$FAKE_BUILD_RC"
  DATA_DIR=$F/data GH_FINGERPRINT=$(fp_of "$1") bash -c '
    set -euo pipefail; . "$0/common.sh"; . "$0/releases.sh"
    b=$DATA_DIR/releases/$1.building
    mkdir -p "$b/graph"; touch "$b/graph/properties"
    [[ -z $2 ]] || touch "$b/graph/bad"
    swap_in "$1"; prune_releases 2' "$svc" "$FAKE_STAMP" "\${FAKE_BAD_GRAPH:-}"
}
# Healthy: running, an image that starts, a graph that is not broken, and a graph built
# by the same code as the image (an older graph may not load on a newer image).
health() {
  local img cur
  img=$(cat "$F/container"); cur=$(readlink "$F/data/current")
  [[ -n $cur && ! -f $F/data/$cur/graph/bad && ! -f $F/images/$img.bad ]] || { echo unhealthy; return; }
  [[ ! -f $F/data/$cur/built-by || $(cat "$F/data/$cur/built-by") == "$(fp_of "$img")" ]] && echo healthy || echo unhealthy
}
case "$1 $2" in
  'compose ps')
    if [[ $3 == -aq ]]; then [[ $state == absent ]] || echo cid
    else [[ $state == running ]] && echo cid; fi ;;
  'compose stop') echo stopped >"$F/state"; log stop ;;
  'compose start') echo running >"$F/state"; log start ;;
  'compose up') cp "$F/tag" "$F/container"; echo running >"$F/state"; log "\${*:2}" ;;
  'compose run')
    log "run server=$state limit=\${GH_MEM_LIMIT:-} \${*: -1}"
    case \${*: -1} in
      --rollback | --mark-good) in_image "$(cat "$F/tag")" "\${*: -1}"; exit ;;
      *) fake_build "$(cat "$F/tag")"; exit ;;
    esac ;;
  'compose exec')
    log "exec \${*: -1}"
    img=$(cat "$F/container")
    # A container from before --mark-good existed refuses the option.
    [[ $state == running && ! -f $F/images/$img.old ]] || exit 1
    in_image "$img" "\${*: -1}"; exit ;;
  'inspect -f')
    case $3 in
      *Health*) [[ $state == running ]] && health ;;
      *Config.Image*) echo offlead-graphhopper:11.1 ;;
      *Image*) cat "$F/container" ;;
    esac ;;
  'image inspect') [[ -f $F/images/$3 ]] || exit 1 ;;
  'tag '*) log "tag $2 $3"; [[ $3 != offlead-graphhopper:11.1 ]] || echo "$2" >"$F/tag" ;;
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

  const A = '20261025T030000Z'; // the release the live server runs
  const week = (n: number) => `2026110${n}T030000Z`;

  interface Setup {
    server?: 'running' | 'stopped' | 'absent';
    /** Releases on the volume: stamp → the fingerprint that built it ('' for none). */
    releases?: Record<string, string>;
    current?: string;
    lastGood?: string;
    /** Images present: id → fingerprint. */
    images?: Record<string, string>;
    /** The id the service's tag points at, and the container's image. */
    tag?: string;
    container?: string;
    /** Images whose server never becomes healthy, or that predate --mark-good. */
    badImages?: string[];
    oldImages?: string[];
  }

  function makeBox(env: string[] = box, setup: Setup = {}) {
    const {
      server = 'running',
      releases = { [A]: 'fp-one' },
      current = A,
      lastGood,
      images = { img1: 'fp-one' },
      tag = 'img1',
      container = tag,
    } = setup;
    const dir = mkdtempSync(join(tmpdir(), 'gh-update-'));
    mkdirSync(join(dir, 'bin'));
    writeFileSync(join(dir, 'bin', 'docker'), fakeDocker);
    chmodSync(join(dir, 'bin', 'docker'), 0o755);
    copyFileSync(resolve(root, 'services/graphhopper/deploy/update.sh'), join(dir, 'update.sh'));
    writeFileSync(join(dir, '.env'), `${env.join('\n')}\n`);
    writeFileSync(join(dir, 'state'), `${server}\n`);
    writeFileSync(join(dir, 'tag'), `${tag}\n`);
    writeFileSync(join(dir, 'container'), `${container}\n`);
    writeFileSync(join(dir, 'calls'), '');
    mkdirSync(join(dir, 'images'));
    for (const [id, fp] of Object.entries(images)) writeFileSync(join(dir, 'images', id), fp);
    for (const id of setup.badImages ?? []) writeFileSync(join(dir, 'images', `${id}.bad`), '');
    for (const id of setup.oldImages ?? []) writeFileSync(join(dir, 'images', `${id}.old`), '');
    const data = join(dir, 'data');
    mkdirSync(join(data, 'releases'), { recursive: true });
    for (const [stamp, fp] of Object.entries(releases)) {
      mkdirSync(join(data, 'releases', stamp, 'graph'), { recursive: true });
      writeFileSync(join(data, 'releases', stamp, 'graph', 'properties'), '');
      if (fp) writeFileSync(join(data, 'releases', stamp, 'built-by'), `${fp}\n`);
    }
    if (server !== 'absent') symlinkSync(`releases/${current}`, join(data, 'current'));
    if (lastGood) writeFileSync(join(data, 'last-good'), `${lastGood} fp-one\n`);
    return dir;
  }

  function run(dir: string, vars: Record<string, string> = {}) {
    writeFileSync(join(dir, 'calls'), '');
    const r = spawnSync('bash', [join(dir, 'update.sh')], {
      encoding: 'utf8',
      env: {
        PATH: `${join(dir, 'bin')}:${process.env.PATH ?? ''}`,
        FAKE_DIR: dir,
        GH_SERVICE: resolve(root, 'services/graphhopper'),
        FAKE_STAMP: week(1),
        HOST_MEM: '23g',
        HEALTH_TIMEOUT: '0',
        ...vars,
      },
    });
    const calls = readFileSync(join(dir, 'calls'), 'utf8').split('\n').filter(Boolean);
    return { status: r.status, out: `${r.stdout}${r.stderr}`, calls };
  }

  /** What is on the volume and in docker after a run. */
  function look(dir: string) {
    const data = join(dir, 'data');
    const text = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8').trim() : null);
    return {
      releases: readdirSync(join(data, 'releases')).sort(),
      failed: readdirSync(join(data, 'releases')).filter((r) =>
        existsSync(join(data, 'releases', r, 'FAILED')),
      ),
      current: existsSync(join(data, 'current'))
        ? readlinkSync(join(data, 'current')).replace('releases/', '')
        : null,
      lastGood: text(join(data, 'last-good')),
      state: text(join(dir, 'state')),
      tag: text(join(dir, 'tag')),
      container: text(join(dir, 'container')),
    };
  }

  function update(
    env: string[],
    vars: Record<string, string> = {},
    server: Setup['server'] = 'running',
  ) {
    const dir = makeBox(env, { server, lastGood: server === 'absent' ? undefined : A });
    const r = run(dir, vars);
    const after = look(dir);
    rmSync(dir, { recursive: true, force: true });
    return { ...r, ...after };
  }

  // After a build the server is a new container from the current image, never a
  // restart of the old one: an older image cannot read a newer graph (docs/evidence/GH-EV).
  const recreate = 'up -d --force-recreate graphhopper';
  // The healthy live server records its release first, from inside its own container.
  const markLive = 'exec --mark-good';

  it('stops the live server when it and the build do not fit, builds with the build limit, starts it again', () => {
    const r = update(box);
    expect(r.out).toContain('stopping GraphHopper for the build');
    expect(r.calls).toEqual([
      markLive,
      'stop',
      'run server=stopped limit=21g build-graph',
      recreate,
      markLive,
    ]);
    expect(r.state).toBe('running');
    expect(r.status).toBe(0);
  });

  it('starts the server again on the old graph when the build fails', () => {
    const r = update(box, { FAKE_BUILD_RC: '1' });
    expect(r.calls).toEqual([
      markLive,
      'stop',
      'run server=stopped limit=21g build-graph',
      'start',
    ]);
    expect(r.state).toBe('running');
    expect(r.current).toBe(A);
    expect(r.out).toContain('the build failed');
    expect(r.status).not.toBe(0);
  });

  it('keeps the server up when both fit, or when told to', () => {
    const fits = update(box, { HOST_MEM: '48g' });
    expect(fits.calls).toEqual([
      markLive,
      'run server=running limit=21g build-graph',
      recreate,
      markLive,
    ]);
    expect(fits.status).toBe(0);
    const told = update([...box, 'BUILD_STOPS_SERVER=0']);
    expect(told.calls[1]).toBe('run server=running limit=21g build-graph');
    expect(told.out).toContain('WARNING');
    const always = update([...box, 'BUILD_STOPS_SERVER=1'], { HOST_MEM: '48g' });
    expect(always.calls[1]).toBe('stop');
  });

  it('refuses, before stopping anything, a heap that does not fit in the build limit', () => {
    const r = update([...box, 'AREAS_XMX=21g']);
    expect(r.calls).toEqual([]);
    expect(r.out).toContain('AREAS_XMX=21g does not fit');
    expect(r.status).not.toBe(0);
  });

  it('healthy update: the new release becomes the last good one, and the old one stays as a spare', () => {
    const dir = makeBox(box, { releases: { '20261018T030000Z': 'fp-one', [A]: 'fp-one' } });
    const r = run(dir);
    expect(r.status).toBe(0);
    expect(look(dir)).toMatchObject({
      current: week(1),
      lastGood: `${week(1)} fp-one`,
      // Pruned to 2: the new one and the newest other.
      releases: [A, week(1)],
    });
    rmSync(dir, { recursive: true, force: true });
  });

  it('unhealthy, then healthy the next week: back on the last good graph, the failed one deleted', () => {
    const dir = makeBox(box, { lastGood: A });
    const bad = run(dir, { FAKE_BAD_GRAPH: '1' });
    expect(bad.calls).toEqual([
      markLive,
      'stop',
      'run server=stopped limit=21g build-graph',
      recreate,
      // The rollback container gets the server's limit from .env (compose reads it).
      'run server=running limit= --rollback',
      recreate,
    ]);
    expect(bad.status).not.toBe(0);
    expect(bad.out).toContain('healthy on the last good release');
    expect(look(dir)).toMatchObject({ current: A, lastGood: `${A} fp-one`, releases: [A] });

    const good = run(dir, { FAKE_STAMP: week(2) });
    expect(good.status).toBe(0);
    expect(look(dir)).toMatchObject({
      current: week(2),
      lastGood: `${week(2)} fp-one`,
      releases: [A, week(2)],
      state: 'running',
    });
    rmSync(dir, { recursive: true, force: true });
  });

  it('two unhealthy weeks in a row: both roll back to the same good graph, which pruning keeps', () => {
    // An older release too: by stamp it would outlive the good one under "keep the 2 newest".
    const dir = makeBox(box, { releases: { '20261018T030000Z': 'fp-one', [A]: 'fp-one' } });
    for (const n of [1, 2]) {
      const r = run(dir, { FAKE_BAD_GRAPH: '1', FAKE_STAMP: week(n) });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('healthy on the last good release');
      const after = look(dir);
      expect(after).toMatchObject({ current: A, lastGood: `${A} fp-one`, state: 'running' });
      expect(after.releases).toContain(A);
      expect(after.releases).not.toContain(week(n));
    }
    rmSync(dir, { recursive: true, force: true });
  });

  it('image changed and its server fails: back to the previous image and the last good graph together', () => {
    // img2 (fingerprint fp-two) was built since; its graph can be built, but its server never
    // becomes healthy. A rollback to A on img2 would not load (A was built by fp-one).
    const dir = makeBox(box, {
      images: { img1: 'fp-one', img2: 'fp-two' },
      tag: 'img2',
      container: 'img1',
      badImages: ['img2'],
    });
    const r = run(dir);
    expect(r.calls).toEqual([
      markLive,
      'stop',
      'run server=stopped limit=21g build-graph',
      recreate,
      'run server=running limit= --rollback', // refused: A was served by fp-one
      'tag img2 offlead-graphhopper-failed',
      'tag img1 offlead-graphhopper:11.1',
      'run server=running limit= --rollback',
      recreate,
    ]);
    expect(r.out).toContain('ROLLBACK REFUSED');
    expect(r.out).toContain('going back to the previous image as well');
    expect(r.status).not.toBe(0);
    expect(look(dir)).toMatchObject({
      current: A,
      lastGood: `${A} fp-one`,
      releases: [A],
      tag: 'img1',
      container: 'img1',
      state: 'running',
    });
    rmSync(dir, { recursive: true, force: true });
  });

  it('image changed and the previous image is gone: refuses loudly and keeps the new release', () => {
    const dir = makeBox(box, {
      images: { img2: 'fp-two' },
      tag: 'img2',
      container: 'img1',
      lastGood: A,
      badImages: ['img2'],
      server: 'stopped', // so no mark from the live server either
    });
    const r = run(dir);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('ROLLBACK REFUSED: the last good release');
    expect(r.out).toContain('no previous image here to go back to');
    expect(r.calls.filter((c) => c.startsWith('tag'))).toEqual([]);
    expect(look(dir)).toMatchObject({
      current: week(1),
      failed: [week(1)],
      lastGood: `${A} fp-one`,
      releases: [A, week(1)],
      tag: 'img2',
    });
    rmSync(dir, { recursive: true, force: true });
  });

  it('a healthy new image: its release is recorded with its own fingerprint', () => {
    const dir = makeBox(box, {
      images: { img1: 'fp-one', img2: 'fp-two' },
      tag: 'img2',
      container: 'img1',
    });
    expect(run(dir).status).toBe(0);
    expect(look(dir)).toMatchObject({ current: week(1), lastGood: `${week(1)} fp-two` });
    rmSync(dir, { recursive: true, force: true });
  });

  it('first graph: healthy, it is the last good one; unhealthy, it stays (marked failed) until a good one replaces it', () => {
    const first = makeBox(box, { server: 'absent', releases: {} });
    const ok = run(first);
    expect(ok.calls).toEqual(['run server=absent limit=21g build-graph', recreate, markLive]);
    expect(ok.status).toBe(0);
    expect(look(first)).toMatchObject({
      current: week(1),
      lastGood: `${week(1)} fp-one`,
      state: 'running',
    });
    rmSync(first, { recursive: true, force: true });

    const dir = makeBox(box, { server: 'absent', releases: {} });
    const bad = run(dir, { FAKE_BAD_GRAPH: '1' });
    expect(bad.status).not.toBe(0);
    expect(bad.out).toContain('NOTHING TO ROLL BACK TO');
    expect(look(dir)).toMatchObject({ current: week(1), failed: [week(1)], lastGood: null });
    const next = run(dir, { FAKE_STAMP: week(2) });
    expect(next.status).toBe(0);
    expect(look(dir)).toMatchObject({
      current: week(2),
      lastGood: `${week(2)} fp-one`,
      releases: [week(2)],
    });
    rmSync(dir, { recursive: true, force: true });
  });

  it('a failed first build leaves nothing behind and no server', () => {
    const dir = makeBox(box, { server: 'absent', releases: {} });
    const r = run(dir, { FAKE_BUILD_RC: '1' });
    expect(r.status).not.toBe(0);
    expect(r.calls).toEqual(['run server=absent limit=21g build-graph']);
    expect(look(dir)).toMatchObject({ current: null, releases: [], state: 'absent' });
    rmSync(dir, { recursive: true, force: true });
  });

  it('the server as deployed before last-good existed: recorded by a one-off container, then updated', () => {
    // Oracle on 2026-10-30: the UK release current, London beside it, no last-good, no
    // built-by, and a live container whose build-graph.sh has no --mark-good.
    const uk = '20261029T211253Z';
    const london = '20261029T150947Z';
    const dir = makeBox(box, {
      releases: { [london]: '', [uk]: '' },
      current: uk,
      images: { img0: 'fp-one', img1: 'fp-one' },
      tag: 'img1',
      container: 'img0',
      oldImages: ['img0'],
    });
    const r = run(dir);
    expect(r.calls.slice(0, 2)).toEqual([markLive, 'run server=running limit= --mark-good']);
    expect(r.status).toBe(0);
    expect(look(dir)).toMatchObject({
      current: week(1),
      lastGood: `${week(1)} fp-one`,
      releases: [uk, week(1)], // London pruned; the UK release kept as the spare
    });
    rmSync(dir, { recursive: true, force: true });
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
