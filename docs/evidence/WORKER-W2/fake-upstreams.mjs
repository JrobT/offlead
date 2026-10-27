// A stand-in for ORS, GraphHopper and postcodes.io, for the curl transcripts.
// Answers from the Worker's own test fixtures (London, hand-built), so no key
// and no live quota is used. Run: node fake-upstreams.mjs [port]
//
//   POST /ors            ORS directions: a round trip (options.round_trip.seed) or point-to-point
//   POST /gh/route       GraphHopper /route (round_trip or point-to-point); 400 for a detail the graph lacks
//   GET  /postcodes/:pc  postcodes.io
//   POST /_mode          {"gh": "ok" | "fail", "ors": "ok" | "429"}  switch behaviour
//
// Every request is logged as "<method> <path>" only (no bodies, no coordinates).
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const port = Number(process.argv[2] ?? 18793);
const fixtureDir = fileURLToPath(new URL('../../../apps/worker/test/fixtures/', import.meta.url));
const loop = (seed) => JSON.parse(readFileSync(`${fixtureDir}ors-loop-seed-${seed % 14}.json`, 'utf8'));
const mode = { gh: 'ok', ors: 'ok' };

function orsResponse(body) {
  const fixture = loop(body.options?.round_trip?.seed ?? 0);
  const feature = fixture.features[0];
  const last = feature.geometry.coordinates.length - 1;
  if (body.options?.round_trip) {
    // waytype: footway, path, street, state road, construction
    feature.properties.extras = {
      waytype: {
        values: [[0, 10, 7], [10, 20, 4], [20, 30, 3], [30, last - 4, 1], [last - 4, last, 10]],
      },
    };
  }
  return fixture;
}

function ghResponse(body) {
  const fixture = loop(body['round_trip.seed'] ?? 0);
  const feature = fixture.features[0];
  const last = feature.geometry.coordinates.length - 1;
  const path = {
    distance: feature.properties.summary.distance,
    time: feature.properties.summary.duration * 1000,
    points: { type: 'LineString', coordinates: feature.geometry.coordinates },
  };
  if (body.algorithm === 'round_trip') {
    path.details = {
      // GraphHopper 11.1 writes road_class in lower case.
      road_class: [[0, 10, 'footway'], [10, 20, 'path'], [20, 30, 'residential'], [30, last - 4, 'primary'], [last - 4, last, 'platform']],
      road_environment: [[0, last, 'road']],
    };
  }
  return { info: { took: 5 }, paths: [path] };
}

const postcodes = {
  SW40AA: { postcode: 'SW4 0AA', latitude: 51.46174, longitude: -0.13853 },
  SW99ZZ: { postcode: 'SW9 9ZZ', latitude: null, longitude: null },
};

createServer((req, res) => {
  const send = (status, json) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(json));
  };
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const path = req.url.split('?')[0];
    console.log(`${req.method} ${path}`);
    const body = raw ? JSON.parse(raw) : {};
    if (req.method === 'POST' && path === '/_mode') {
      Object.assign(mode, body);
      return send(200, mode);
    }
    if (req.method === 'POST' && path === '/ors') {
      if (mode.ors === '429') return send(429, { error: { code: 4029, message: 'Rate limit exceeded' } });
      return send(200, orsResponse(body));
    }
    if (req.method === 'POST' && path === '/gh/route') {
      // What the Worker asked for (no coordinates): the profile, the details, whether a custom model came along.
      console.log(
        `  gh request: profile=${body.profile} algorithm=${body.algorithm ?? 'none'} details=${(body.details ?? []).join('+')} custom_model=${'custom_model' in body}`,
      );
      // Like the real service: a detail the graph does not have is a 400.
      if ((body.details ?? []).some((d) => !['road_class', 'road_environment'].includes(d))) {
        return send(400, { message: 'Cannot find detail: ' + body.details.join(',') });
      }
      if (mode.gh === 'fail') return send(503, { message: 'down' });
      return send(200, ghResponse(body));
    }
    if (req.method === 'GET' && path.startsWith('/postcodes/')) {
      const hit = postcodes[path.slice('/postcodes/'.length)];
      return hit ? send(200, { status: 200, result: hit }) : send(404, { status: 404, error: 'Postcode not found' });
    }
    send(404, { error: 'not found' });
  });
}).listen(port, '127.0.0.1', () => console.log(`fake upstreams on :${port}`));
