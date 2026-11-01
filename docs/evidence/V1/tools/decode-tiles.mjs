import { readFileSync, writeFileSync } from 'node:fs';
const NM = new URL('../../../../node_modules/.pnpm', import.meta.url).href;
const { VectorTile } = await import(`${NM}/@mapbox+vector-tile@3.0.0/node_modules/@mapbox/vector-tile/index.js`);
const PbfMod = await import(`${NM}/pbf@5.1.2/node_modules/pbf/index.js`); const Pbf = PbfMod.PbfReader;
const W = -0.172, E = -0.122, N = 51.467, S = 51.4495;
const KY = 111195, KX = KY * Math.cos(51.458 * Math.PI / 180);
const proj = ([lng, lat]) => [Math.round((lng - W) * KX), Math.round((N - lat) * KY)];
const out = { width: Math.round((E - W) * KX), height: Math.round((N - S) * KY), layers: {} };
const add = (k, g) => (out.layers[k] ??= []).push(g);
const counts = {};
for (const x of [8184, 8185, 8186]) for (const y of [5451, 5452]) {
  const vt = new VectorTile(new Pbf(readFileSync(`14-${x}-${y}.pbf`)));
  for (const [name, layer] of Object.entries(vt.layers)) {
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      const gj = f.toGeoJSON(x, y, 14);
      const c = f.properties.class ?? '';
      counts[`${name}:${c}:${gj.geometry.type}`] = (counts[`${name}:${c}:${gj.geometry.type}`] ?? 0) + 1;
      let key = null;
      if (name === 'park') key = 'park';
      else if (name === 'landcover' && ['grass', 'wood'].includes(c)) key = c;
      else if (name === 'landuse' && ['grass', 'park', 'recreation_ground', 'cemetery', 'pitch'].includes(c)) key = 'grass';
      else if (name === 'water') key = 'water';
      else if (name === 'building') key = 'building';
      else if (name === 'transportation') key = ['path', 'track'].includes(c) ? 'path' : ['primary', 'secondary', 'tertiary', 'trunk'].includes(c) ? 'road' : ['minor', 'service'].includes(c) ? 'street' : c === 'rail' ? 'rail' : null;
      if (!key) continue;
      const g = gj.geometry;
      const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : null;
      const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : null;
      if (polys) for (const p of polys) add(key, { t: 'poly', rings: p.map((r) => r.map(proj)), name: f.properties.name });
      if (lines) for (const l of lines) add(key, { t: 'line', pts: l.map(proj), sub: f.properties.subclass });
    }
  }
}
writeFileSync('map.json', JSON.stringify(out));
console.log(out.width, out.height, Object.fromEntries(Object.entries(out.layers).map(([k, v]) => [k, v.length])));
console.log(Object.entries(counts).filter(([k]) => /park|landcover|water|transportation:path|landuse/.test(k)).join('\n'));
