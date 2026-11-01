import { readFileSync, writeFileSync } from 'node:fs';
const m = JSON.parse(readFileSync('map.json', 'utf8'));
const BB = [650, 420, 2350, 1700];
const inBB = ([x, y]) => x > BB[0] && x < BB[2] && y > BB[1] && y < BB[3];
const greens = [...m.layers.grass, ...m.layers.wood, ...(m.layers.park ?? [])].filter((f) => f.t === 'poly' && f.rings[0].some(inBB));
const pip = ([x, y], ring) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
const inGreen = (p) => greens.some((f) => pip(p, f.rings[0]) && !f.rings.slice(1).some((h) => pip(p, h)));
const key = ([x, y]) => `${Math.round(x / 8)},${Math.round(y / 8)}`;
const nodes = new Map(), adj = new Map(), segs = new Set();
const node = (p) => { const k = key(p); if (!nodes.has(k)) { nodes.set(k, p); adj.set(k, []); } return k; };
const commonPaths = [];
for (const f of m.layers.path) {
  if (f.t !== 'line') continue;
  let run = [];
  for (let i = 1; i < f.pts.length; i++) {
    const a = f.pts[i - 1], b = f.pts[i], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (!inBB(mid) || !inGreen(mid)) { if (run.length > 1) commonPaths.push(run); run = []; continue; }
    if (!run.length) run.push(a); run.push(b);
    const ka = node(a), kb = node(b); if (ka === kb) continue;
    const id = ka < kb ? ka + '|' + kb : kb + '|' + ka; if (segs.has(id)) continue; segs.add(id);
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    adj.get(ka).push([kb, d, id]); adj.get(kb).push([ka, d, id]);
  }
  if (run.length > 1) commonPaths.push(run);
}
// keep the largest connected component
const comp = new Map(); let best = null;
for (const k of nodes.keys()) { if (comp.has(k)) continue; const st = [k], seen = [k]; comp.set(k, k); while (st.length) { const u = st.pop(); for (const [v] of adj.get(u)) if (!comp.has(v)) { comp.set(v, k); st.push(v); seen.push(v); } } if (!best || seen.length > best.length) best = seen; }
const live = new Set(best);
console.log('nodes', nodes.size, 'component', live.size, 'segs', segs.size, 'paths', commonPaths.length);
function dijkstra(s, t, used) {
  const dist = new Map([[s, 0]]), prev = new Map(), done = new Set(); const q = [[0, s]];
  while (q.length) { q.sort((a, b) => a[0] - b[0]); const [d, u] = q.shift(); if (done.has(u)) continue; done.add(u); if (u === t) break;
    for (const [v, w, id] of adj.get(u)) { if (!live.has(v)) continue; const nd = d + w * (used.has(id) ? 6 : 1); if (nd < (dist.get(v) ?? Infinity)) { dist.set(v, nd); prev.set(v, [u, id]); q.push([nd, v]); } } }
  if (!prev.has(t) && s !== t) return null; const path = [t], ids = []; let c = t; while (c !== s) { const [p, id] = prev.get(c); ids.push(id); path.push(p); c = p; } return { path: path.reverse(), ids: ids.reverse() };
}
const nearest = (p) => { let b, bd = Infinity; for (const k of live) { const q = nodes.get(k), d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < bd) { bd = d; b = k; } } return b; };
const start = nearest([2120, 640]);
const liveArr = [...live];
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
function loopVia(ws) {
  const used = new Set(); let path = [], ids = [];
  const pts = [start, ...ws, start];
  for (let i = 1; i < pts.length; i++) { const r = dijkstra(pts[i - 1], pts[i], used); if (!r) return null; r.ids.forEach((id) => used.add(id)); path = path.concat(i > 1 ? r.path.slice(1) : r.path); ids = ids.concat(r.ids); }
  const coords = path.map((k) => nodes.get(k)); let len = 0; for (let i = 1; i < coords.length; i++) len += Math.hypot(coords[i][0] - coords[i - 1][0], coords[i][1] - coords[i - 1][1]);
  const uniq = new Set(ids).size;
  let area = 0; for (let i = 1; i < coords.length; i++) area += coords[i - 1][0] * coords[i][1] - coords[i][0] * coords[i - 1][1];
  const roundness = (4 * Math.PI * Math.abs(area / 2)) / (len * len);
  const sx = (a, b, c, d) => { const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])); return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0; };
  let cross = 0; for (let i = 1; i < coords.length; i++) for (let j = i + 2; j < coords.length; j++) if (sx(coords[i - 1], coords[i], coords[j - 1], coords[j])) cross++;
  return { coords, len, reuse: 1 - uniq / ids.length, roundness, cross };
}
const out = {};
for (const [name, L, n] of [['20', 1450, 2], ['40', 2900, 2], ['60', 4200, 4]]) {
  let bestL = null;
  for (let i = 0; i < 4000; i++) {
    const ws = Array.from({ length: n }, () => liveArr[Math.floor(rnd() * liveArr.length)]);
    const r = loopVia(ws); if (!r) continue;
    const score = Math.abs(r.len - L) / L + r.reuse * 8 + r.cross * 0.3 + (1 - r.roundness) * 0.3;
    if (!bestL || score < bestL.score) bestL = { ...r, score };
  }
  console.log(name, Math.round(bestL.len), 'reuse', bestL.reuse.toFixed(2), 'cross', bestL.cross, 'round', bestL.roundness.toFixed(2));
  out[name] = bestL;
}
// Douglas-Peucker
const dp = (pts, eps) => { if (pts.length < 3) return pts; let dmax = 0, idx = 0; const [a, b] = [pts[0], pts.at(-1)]; for (let i = 1; i < pts.length - 1; i++) { const p = pts[i]; const d = Math.abs((b[1] - a[1]) * p[0] - (b[0] - a[0]) * p[1] + b[0] * a[1] - b[1] * a[0]) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1); if (d > dmax) { dmax = d; idx = i; } } return dmax > eps ? [...dp(pts.slice(0, idx + 1), eps).slice(0, -1), ...dp(pts.slice(idx), eps)] : [a, b]; };
const dpLoop = (c, eps) => { let far = 1, fd = 0; c.forEach((p, i) => { const d = Math.hypot(p[0] - c[0][0], p[1] - c[0][1]); if (d > fd) { fd = d; far = i; } }); return [...dp(c.slice(0, far + 1), eps).slice(0, -1), ...dp(c.slice(far), eps)]; };
const vec = { width: m.width, height: m.height, start: nodes.get(start),
  loops: Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { lengthM: Math.round(v.len), pts: dpLoop(v.coords, 1.5) }])),
  paths: commonPaths.map((p) => dp(p, 1.5)) };
writeFileSync('vector.json', JSON.stringify(vec));
console.log('vector.json', JSON.stringify(vec).length);
