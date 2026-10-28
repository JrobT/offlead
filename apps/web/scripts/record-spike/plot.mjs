// T5: renders the fed route against the recorded track, plus fix and save
// intervals over time, to <evidence-dir>/route-vs-track.png.
//
//   node apps/web/scripts/record-spike/plot.mjs <evidence-dir>
//
// Static SVG in a page, screenshotted with Playwright's Chromium. The table
// twin of this chart is summary.csv (analyze.mjs).
import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyse, MAX_GAP_MS, MAX_SAVE_INTERVAL_MS } from './analyze.mjs';

const dir = process.argv[2] ?? '.';
const {
  summary: s,
  fedCoords,
  recCoords,
  intervals,
  saveIntervals,
  journalIntervals,
  drive,
} = analyse(dir);

// DESIGN.md light tokens.
const C = {
  bg: '#FFFFFF',
  text: '#122117',
  muted: '#4D5C52',
  grid: '#DCE5DD',
  band: '#F1F3EE',
  bandStrong: '#DCE5DD',
  fed: '#C9E4CF',
  track: '#C2185B',
  primary: '#14532D',
  error: '#B42318',
  // Reference categorical slots 1 and 2 (dataviz palette), validated as a pair.
  dexie: '#2a78d6',
  journal: '#eb6834',
};
const esc = (t) =>
  String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const at = (name) => drive.events.find((e) => e.name === name)?.at;
const t0 = drive.t0;
const clock = (ms) => new Date(ms).toISOString().slice(11, 19);

// ---- Map -------------------------------------------------------------------
const MAP = { w: 760, h: 700, pad: 36 };
const lat0 = fedCoords.reduce((a, c) => a + c[1], 0) / fedCoords.length;
const kx = Math.cos((lat0 * Math.PI) / 180);
const all = [...fedCoords, ...recCoords];
const xs = all.map((c) => c[0] * kx);
const ys = all.map((c) => c[1]);
const [minX, maxX, minY, maxY] = [
  Math.min(...xs),
  Math.max(...xs),
  Math.min(...ys),
  Math.max(...ys),
];
const scale = Math.min(
  (MAP.w - 2 * MAP.pad) / (maxX - minX),
  (MAP.h - 2 * MAP.pad - 40) / (maxY - minY),
);
const ox = (MAP.w - (maxX - minX) * scale) / 2;
const oy = 40 + (MAP.h - 40 - (maxY - minY) * scale) / 2;
const px = ([lng, lat]) => [ox + (lng * kx - minX) * scale, oy + (maxY - lat) * scale];
const path = (coords) =>
  coords
    .map(
      (c, i) =>
        `${i ? 'L' : 'M'}${px(c)
          .map((v) => v.toFixed(1))
          .join(',')}`,
    )
    .join('');
const metresPerDegLat = 111_195;
const scaleBarPx = (200 / metresPerDegLat) * scale;

// Recorded fix nearest to a host time, for the screen-off/on markers.
const fixAt = (hostT) => {
  const times = intervals.map((x) => x.at);
  let best = 0;
  for (let i = 0; i < times.length; i++)
    if (Math.abs(times[i] - hostT) < Math.abs(times[best] - hostT)) best = i;
  return recCoords[intervals[best]?.index ?? 0];
};
const markers = [
  { label: 'Start', t: t0, fill: C.primary },
  { label: `Screen off ${clock(at('screen-off'))}`, t: at('screen-off'), fill: C.text },
  {
    label: `Deep Doze forced ${clock(at('doze-force-idle'))}`,
    t: at('doze-force-idle'),
    fill: C.muted,
  },
  { label: `Doze released ${clock(at('doze-unforce'))}`, t: at('doze-unforce'), fill: C.muted },
  { label: `Screen on ${clock(at('screen-on'))}`, t: at('screen-on'), fill: C.text },
];
const markerSvg = markers
  .map((m, i) => {
    const [x, y] = i === 0 ? px(recCoords[0]) : px(fixAt(m.t));
    const right = x < MAP.w * 0.62;
    const dy = [0, -14, 16, -14, 16][i];
    return `<circle cx="${x}" cy="${y}" r="6" fill="${m.fill}" stroke="${C.bg}" stroke-width="2"/>
      <text x="${right ? x + 12 : x - 12}" y="${y + dy + 4}" text-anchor="${right ? 'start' : 'end'}" font-size="13" font-weight="600" fill="${C.text}">${esc(m.label)}</text>`;
  })
  .join('');

const mapSvg = `<svg width="${MAP.w}" height="${MAP.h}" viewBox="0 0 ${MAP.w} ${MAP.h}" role="img" aria-label="Map of the fed route and the recorded track">
  <g font-size="13" fill="${C.text}">
    <rect x="0" y="4" width="22" height="10" rx="5" fill="${C.fed}"/><text x="30" y="14">Fed route, ${(s.fed.lengthM / 1000).toFixed(2)} km (${s.fed.points} points)</text>
    <rect x="320" y="8" width="22" height="2" fill="${C.track}"/><text x="350" y="14">Recorded track, ${(s.recorded.distanceM / 1000).toFixed(2)} km (${s.recorded.points} fixes)</text>
  </g>
  <path d="${path(fedCoords)}" fill="none" stroke="${C.fed}" stroke-width="14" stroke-linejoin="round" stroke-linecap="round"/>
  <path d="${path(recCoords)}" fill="none" stroke="${C.track}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
  ${markerSvg}
  <g transform="translate(${MAP.pad},${MAP.h - 30})" font-size="12" fill="${C.muted}">
    <rect x="0" y="-4" width="${scaleBarPx}" height="2" fill="${C.muted}"/><text x="${scaleBarPx + 8}" y="0">200 m</text>
  </g>
  <text x="${MAP.pad}" y="${MAP.h - 6}" font-size="12" fill="${C.muted}">Clapham Common, London · max ${s.recorded.maxDeviationM} m off the fed line</text>
</svg>`;

// ---- Timelines -------------------------------------------------------------
const endT = Math.max(...intervals.map((x) => x.at), ...saveIntervals.map((x) => x.at));
const minutes = (t) => (t - t0) / 60_000;
const spanMin = Math.ceil(minutes(endT));

function timeline({
  title,
  series,
  limitS,
  maxS,
  ticks,
  limitLabel,
  bandLabels = 'top',
  height = 230,
}) {
  const W = 760;
  const H = height;
  const [L, R, T, B] = [48, 16, series.length > 1 ? 64 : 28, 34];
  const x = (min) => L + (min / spanMin) * (W - L - R);
  const y = (sec) => T + (1 - Math.min(sec, maxS) / maxS) * (H - T - B);
  const bands = [
    { from: at('screen-off'), to: at('screen-on'), fill: C.band, label: 'Screen off' },
    {
      from: at('doze-force-idle'),
      to: at('doze-unforce'),
      fill: C.bandStrong,
      label: 'Forced deep Doze',
    },
  ]
    .filter((b) => b.from && b.to)
    .map(
      (
        b,
      ) => `<rect x="${x(minutes(b.from))}" y="${T}" width="${x(minutes(b.to)) - x(minutes(b.from))}" height="${H - T - B}" fill="${b.fill}"/>
        <text x="${x(minutes(b.from)) + 6}" y="${bandLabels === 'top' ? T + 16 : H - B - 8}" font-size="12" font-weight="600" fill="${C.muted}">${b.label}</text>`,
    )
    .join('');
  const ticksY = ticks
    .map(
      (v) =>
        `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${C.grid}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" font-size="12" fill="${C.muted}">${v}</text>`,
    )
    .join('');
  const ticksX = Array.from({ length: Math.floor(spanMin / 2) + 1 }, (_, i) => i * 2)
    .map(
      (m) =>
        `<text x="${x(m)}" y="${H - B + 18}" text-anchor="middle" font-size="12" fill="${C.muted}">${m}</text>`,
    )
    .join('');
  const legend =
    series.length > 1
      ? series
          .map(
            (sr, i) =>
              `<rect x="${i * 230}" y="28" width="18" height="3" rx="1.5" fill="${sr.color}"/><text x="${i * 230 + 24}" y="33" font-size="12" fill="${C.text}">${esc(sr.name)}</text>`,
          )
          .join('')
      : '';
  // Later series draw first, so a thin first series stays visible on top.
  const marks = [...series]
    .reverse()
    .filter((sr) => sr.points.length)
    .map((sr, si) => {
      // Steps: each interval holds its value from the previous write to this one.
      const d = sr.points
        .map((p, i) => {
          const [x0, x1, yv] = [x(minutes(p.at - p.ms)), x(minutes(p.at)), y(p.ms / 1000)];
          return `${i ? 'L' : 'M'}${x0.toFixed(1)},${yv.toFixed(1)}H${x1.toFixed(1)}`;
        })
        .join('');
      const peak = sr.points.reduce((m, p) => (p.ms > m.ms ? p : m), sr.points[0]);
      const off = peak.ms / 1000 > maxS;
      const px = x(minutes(peak.at - peak.ms / 2));
      const label = `${series.length > 1 ? `${sr.name}: ` : ''}longest ${(peak.ms / 1000).toFixed(1)} s${off ? ' (off scale)' : ''}`;
      const right = px < W * 0.6;
      // Above the peak, unless that would sit on the limit line: then below it.
      const above = y(peak.ms / 1000) - 6 - si * 14;
      const labelY = Math.abs(above - 4 - y(limitS)) < 10 ? y(peak.ms / 1000) + 18 : above;
      return `<path d="${d}" fill="none" stroke="${sr.color}" stroke-width="${sr.width ?? 2}" stroke-linejoin="round"/>
        <circle cx="${px}" cy="${y(peak.ms / 1000)}" r="4" fill="${sr.color}" stroke="${C.bg}" stroke-width="2"/>
        <text x="${off ? px : right ? px + 8 : px - 8}" y="${off ? T - 8 : labelY}" text-anchor="${off ? 'middle' : right ? 'start' : 'end'}" font-size="12" font-weight="600" fill="${C.text}">${esc(label)}</text>`;
    })
    .join('');
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">
    <text x="0" y="16" font-size="15" font-weight="700" fill="${C.text}">${esc(title)}</text>
    ${legend}${bands}${ticksY}
    <line x1="${L}" x2="${W - R}" y1="${y(limitS)}" y2="${y(limitS)}" stroke="${C.error}" stroke-width="1.5" stroke-dasharray="6 4"/>
    <text x="${W - R}" y="${y(limitS) - 6}" text-anchor="end" font-size="12" font-weight="600" fill="${C.error}">${esc(limitLabel)}</text>
    ${marks}
    ${ticksX}
    <text x="${W - R}" y="${H - 2}" text-anchor="end" font-size="12" fill="${C.muted}">minutes since Start</text>
  </svg>`;
}

const fixChart = timeline({
  title: 'Seconds between fixes',
  series: [{ name: 'Fixes', points: intervals, color: C.track }],
  limitS: MAX_GAP_MS / 1000,
  maxS: 35,
  ticks: [0, 10, 20, 30],
  limitLabel: '30 s limit',
});
const saveChart = timeline({
  title: 'Seconds between writes that survive a kill',
  series: [
    { name: 'IndexedDB (Dexie) saves', points: saveIntervals, color: C.dexie, width: 1.5 },
    ...(journalIntervals.length
      ? [{ name: 'Native journal writes', points: journalIntervals, color: C.journal, width: 4 }]
      : []),
  ],
  limitS: MAX_SAVE_INTERVAL_MS / 1000,
  maxS: 12,
  ticks: [0, 5, 10],
  limitLabel: '10 s limit',
  bandLabels: 'bottom',
  height: 250,
});

const tiles = [
  ['Longest gap', `${s.gaps.maxGapS.toFixed(1)} s`, `between fixes · limit 30 s`],
  [
    'Distance',
    `${s.recorded.distanceErrorPct > 0 ? '+' : s.recorded.distanceErrorPct < 0 ? '−' : ''}${Math.abs(s.recorded.distanceErrorPct).toFixed(2)}%`,
    `${(s.recorded.distanceM / 1000).toFixed(2)} of ${(s.fed.lengthM / 1000).toFixed(2)} km · limit ±5%`,
  ],
  [
    'Screen off',
    `${(s.gaps.screenOffSeconds / 60).toFixed(1)} min`,
    `${s.gaps.screenOffFixes} fixes recorded`,
  ],
  // T14 (PLOT_T14=1): the recorder journals each fix in the callback that
  // receives it, so this is the location provider's own delivery delay.
  [
    process.env.PLOT_T14 === '1' ? 'Fix time to journal' : 'Longest unsaved',
    `${s.durable.maxUnsavedFixS.toFixed(1)} s`,
    s.journal.writes
      ? `${process.env.PLOT_T14 === '1' ? 'provider delay incl. · ' : ''}Dexie alone: ${s.dexie.maxIntervalS.toFixed(0)} s`
      : 'Dexie only (no journal)',
  ],
]
  .map(
    ([label, value, sub]) =>
      `<div class="tile"><div class="label">${esc(label)}</div><div class="value">${esc(value)}</div><div class="sub">${esc(sub)}</div></div>`,
  )
  .join('');

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
  body { margin: 0; background: ${C.bg}; color: ${C.text}; font-family: -apple-system, 'Helvetica Neue', Arial, sans-serif; }
  .page { width: 1620px; padding: 28px 32px; box-sizing: border-box; }
  h1 { font-size: 24px; margin: 0 0 4px; font-weight: 800; }
  .sub-h { color: ${C.muted}; font-size: 14px; margin: 0 0 20px; }
  .cols { display: flex; gap: 24px; align-items: flex-start; }
  .tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 18px; }
  .tile { background: #F4F7F2; border-radius: 14px; padding: 12px 14px; }
  .label { font-size: 12px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: ${C.muted}; }
  .value { font-size: 28px; font-weight: 800; }
  .tile .sub { font-size: 12px; color: ${C.muted}; }
  .note { font-size: 12px; color: ${C.muted}; margin-top: 8px; }
</style></head><body><div class="page">
  <h1>${esc(process.env.PLOT_TITLE ?? 'T5 · Screen-off recording: fed route vs recorded track')}</h1>
  <p class="sub-h">Emulator A15_like_API35 (Android 15) · debug build · ${new Date(t0).toISOString().slice(0, 10)} · fed with <code>adb emu geo fix</code>, 1 point/s, each point 3 s of walking at 4.3 km/h (a 40.5-minute walk in ${Math.round((s.fed.feedSeconds / 60) * 10) / 10} min)</p>
  <div class="cols">
    <div>${mapSvg}</div>
    <div><div class="tiles">${tiles}</div>${fixChart}<div style="height:14px"></div>${saveChart}
      <p class="note">Screen off with KEYCODE_SLEEP, battery unplugged (dumpsys battery unplug) so Doze applies; deep Doze forced with dumpsys deviceidle force-idle. Table view: summary.csv.</p>
    </div>
  </div>
</div></body></html>`;

writeFileSync(join(process.env.T05_SCRATCH ?? dir, 'route-vs-track.html'), html);
const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1620, height: 820 },
  deviceScaleFactor: 1,
});
await page.setContent(html);
await page.screenshot({ path: join(dir, 'route-vs-track.png'), fullPage: true });
await browser.close();
console.log(`wrote ${join(dir, 'route-vs-track.png')}`);
