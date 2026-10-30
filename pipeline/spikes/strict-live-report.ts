// Tables for docs/evidence/STRICT-LIVE/README.md, from pipeline/out/strict-live/analysis.json
// (written by strict-live.ts). Prints markdown to stdout.
//   pnpm --filter @offlead/pipeline exec tsx spikes/strict-live-report.ts [--out strict-live]
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: { out: { type: 'string', default: 'strict-live' } },
});
const here = dirname(fileURLToPath(import.meta.url));
const file = join(resolve(here, '..'), 'out', args.out!, 'analysis.json');
type Setting = 'off' | 'touches' | 'r50' | 'r60' | 'r70';
const SETTINGS: Setting[] = ['off', 'touches', 'r50', 'r60', 'r70'];
const LABEL: Record<Setting, string> = {
  off: 'Off',
  touches: 'Touches only',
  r50: '50% road (now)',
  r60: '60% road',
  r70: '70% road',
};
interface Row {
  place: string;
  kind: string;
  targetMin: number;
  calls: number;
  candidates: number;
  inWindow: number;
  clearApprovedBar: number;
  firstCall: Record<Setting, number>;
  shown: Record<Setting, number>;
  callsUsed: Record<Setting, number>;
  hiddenRoads: Record<Setting, number>;
  hiddenMessy: Record<Setting, number>;
  mismatch: boolean;
  failed: string;
}
interface Detail {
  setting: Setting;
  green: number;
  road: number | null;
  parkPath: number | null;
  retraced: number;
  touches: number;
}
interface PoolLoop {
  green: number;
  road: number | null;
  parkPath: number | null;
  retraced: number;
  touches: number;
  r50: string;
}
const data = JSON.parse(readFileSync(file, 'utf8')) as {
  rows: Row[];
  details: Detail[];
  poolLoops: PoolLoop[];
  reasonTotals: Record<string, number>;
  httpRequests: number;
  failures: string[];
};
const ok = data.rows.filter((r) => !r.failed);
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
const pct = (v: number) => `${Math.round(v * 100)}%`;
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}
const med = (v: number | null) => (v === null ? '-' : v.toFixed(2));
const table = (head: string[], rows: (string | number)[][]) =>
  [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.join(' | ')} |`),
  ].join('\n');

console.log(
  `Requests analysed: ${ok.length} of ${data.rows.length}; failed: ${data.rows.length - ok.length}`,
);
console.log(`HTTP requests to the Worker this run: ${data.httpRequests}`);
console.log(
  `Cross-check mismatches (rankLoops vs r50 emulation): ${ok.filter((r) => r.mismatch).length}\n`,
);

function distribution(key: 'shown' | 'firstCall', rows: Row[]) {
  return SETTINGS.map((s) => {
    const c = [0, 1, 2, 3].map((n) => rows.filter((r) => r[key][s] === n).length);
    const total = sum(rows.map((r) => r[key][s]));
    return [
      LABEL[s],
      total,
      c[3]!,
      c[2]!,
      c[1]!,
      c[0]!,
      pct(c[3]! / rows.length),
      (total / rows.length).toFixed(2),
    ];
  });
}
const DIST_HEAD = [
  'Setting',
  'Loops shown',
  '3 loops',
  '2',
  '1',
  '0',
  'Requests with 3',
  'Mean per request',
];
console.log(`### As the app loads (first call plus top-ups), ${ok.length} requests\n`);
console.log(table(DIST_HEAD, distribution('shown', ok)));
console.log(`\n### First call only (8 candidates), ${ok.length} requests\n`);
console.log(table(DIST_HEAD, distribution('firstCall', ok)));

console.log(
  '\n### Hidden by the bar (in-window loops that cleared the green and out-and-back bar)\n',
);
console.log(
  table(
    ['Setting', 'Hidden as mostly_roads', 'Hidden as messy_shape'],
    SETTINGS.map((s) => [
      LABEL[s],
      sum(ok.map((r) => r.hiddenRoads[s])),
      sum(ok.map((r) => r.hiddenMessy[s])),
    ]),
  ),
);
console.log(
  "(counted in each request's pool when that setting stopped asking, so they depend on top-ups.)",
);

console.log('\n### Candidate funnel at the shipped bar (final pool of each request)\n');
const rt = data.reasonTotals;
console.log(
  table(
    ['Stage', 'Loops'],
    [
      ['Candidates', rt.candidates ?? 0],
      ['Out of the +/-10% window', rt.out_of_window ?? 0],
      ['In the window', rt.in_window ?? 0],
      ['Hidden: below the green / out-and-back bar', rt.below_quality_bar ?? 0],
      ['Hidden: messy_shape (over 2 self-touches)', rt.messy_shape ?? 0],
      ['Hidden: mostly_roads (over 50%)', rt.mostly_roads ?? 0],
      ['Shown', rt.shown ?? 0],
      [
        'Passed every bar but not shown (near-duplicate or outranked)',
        rt.duplicate_or_outranked ?? 0,
      ],
    ],
  ),
);

console.log('\n### Shown loops, medians\n');
console.log(
  table(
    [
      'Setting',
      'Loops',
      'Median green',
      'Median road',
      'Median park-path',
      'Median retraced',
      'Median touches',
    ],
    SETTINGS.map((s) => {
      const d = data.details.filter((x) => x.setting === s);
      return [
        LABEL[s],
        d.length,
        med(median(d.map((x) => x.green))),
        med(median(d.flatMap((x) => (x.road === null ? [] : [x.road])))),
        med(median(d.flatMap((x) => (x.parkPath === null ? [] : [x.parkPath])))),
        med(median(d.map((x) => x.retraced))),
        med(median(d.map((x) => x.touches))),
      ];
    }),
  ),
);

console.log(
  '\n### What the 50% bar hides vs what it shows (in-window loops past the green and out-and-back bar)\n',
);
const group = (name: string, f: (l: PoolLoop) => boolean) => {
  const l = data.poolLoops.filter(f);
  return [
    name,
    l.length,
    med(median(l.map((x) => x.green))),
    med(median(l.flatMap((x) => (x.road === null ? [] : [x.road])))),
    med(median(l.flatMap((x) => (x.parkPath === null ? [] : [x.parkPath])))),
    med(median(l.map((x) => x.retraced))),
    med(median(l.map((x) => x.touches))),
  ];
};
console.log(
  table(
    [
      'Group',
      'Loops',
      'Median green',
      'Median road',
      'Median park-path',
      'Median retraced',
      'Median touches',
    ],
    [
      group('Shown', (l) => l.r50 === 'shown'),
      group('Hidden: mostly_roads', (l) => l.r50 === 'mostly_roads'),
      group('Hidden: messy_shape', (l) => l.r50 === 'messy_shape'),
      group('Not shown: duplicate or outranked', (l) => l.r50 === 'duplicate_or_outranked'),
    ],
  ),
);

console.log('\n### Road share of in-window loops that cleared the green and out-and-back bar\n');
const bands: [string, number, number][] = [
  ['0-30%', 0, 0.3],
  ['30-40%', 0.3, 0.4],
  ['40-50%', 0.4, 0.5],
  ['50-60%', 0.5, 0.6],
  ['60-70%', 0.6, 0.7],
  ['70-80%', 0.7, 0.8],
  ['80-100%', 0.8, 1.0001],
];
const withRoad = data.poolLoops.filter((l) => l.road !== null);
console.log(
  table(
    ['Road share', 'Loops', 'Share of loops', 'Median green', 'Median park-path'],
    bands.map(([name, lo, hi]) => {
      const l = withRoad.filter((x) => x.road! > lo - (lo === 0 ? 1 : 0) && x.road! <= hi);
      return [
        name,
        l.length,
        pct(l.length / withRoad.length),
        med(median(l.map((x) => x.green))),
        med(median(l.flatMap((x) => (x.parkPath === null ? [] : [x.parkPath])))),
      ];
    }),
  ),
);

console.log('\n### By target (as the app loads), mean loops per request\n');
console.log(
  table(
    ['Target', 'Requests', ...SETTINGS.map((s) => LABEL[s]), 'Requests under 3 at 50%'],
    [20, 40, 60].map((t) => {
      const r = ok.filter((x) => x.targetMin === t);
      return [
        `${t} min`,
        r.length,
        ...SETTINGS.map((s) => (sum(r.map((x) => x.shown[s])) / r.length).toFixed(2)),
        r.filter((x) => x.shown.r50 < 3).length,
      ];
    }),
  ),
);

console.log('\n### By kind of place, mean loops per request\n');
const kinds = [...new Set(ok.map((r) => r.kind))];
console.log(
  table(
    ['Kind', 'Requests', ...SETTINGS.map((s) => LABEL[s])],
    kinds.map((k) => {
      const r = ok.filter((x) => x.kind === k);
      return [
        k,
        r.length,
        ...SETTINGS.map((s) => (sum(r.map((x) => x.shown[s])) / r.length).toFixed(2)),
      ];
    }),
  ),
);

console.log('\n### Requests where 50% shows fewer loops than 60% or off\n');
console.log(
  table(
    ['Place', 'Target', 'Off', 'Touches', '50%', '60%', '70%', 'Calls'],
    ok
      .filter((r) => r.shown.r50 < r.shown.off || r.shown.r50 < r.shown.r60)
      .map((r) => [
        r.place,
        `${r.targetMin} min`,
        r.shown.off,
        r.shown.touches,
        r.shown.r50,
        r.shown.r60,
        r.shown.r70,
        r.calls,
      ]),
  ),
);

console.log('\n### Zero-loop requests at 50%\n');
console.log(
  ok
    .filter((r) => r.shown.r50 === 0)
    .map((r) => `${r.place} ${r.targetMin} min (off: ${r.shown.off})`)
    .join('; ') || 'none',
);
if (data.failures.length) console.log('\nFailures:\n' + data.failures.join('\n'));
