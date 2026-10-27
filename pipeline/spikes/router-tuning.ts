// Router spike tuning: puts GraphHopper runs side by side on one compare
// page per start and target, e.g. baseline → tuned, with the reference walk
// (if the runs had one) drawn last.
//
//   pnpm --filter @offlead/pipeline exec tsx spikes/router-tuning.ts \
//     --out out/router-spike/tune/side-by-side \
//     out/router-spike/tune/baseline:"GraphHopper baseline" \
//     out/router-spike/tune/tuned:"GraphHopper tuned"
//
// Each input is <dir>:<label>[:<method id>] (default gh-rt). Then screenshot with
// router-screenshot.ts --dir <out folder name under out/router-spike>.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string', default: 'out/router-spike/tune/side-by-side' },
    subtitle: { type: 'string', default: '' },
  },
});

interface Method {
  id: string;
  label: string;
  row?: boolean;
}
interface StoredSet {
  methods: Method[];
  [key: string]: unknown;
}

// "<dir>:<label>[:<method id>]" (method defaults to gh-rt).
const inputs = positionals.map((p) => {
  const [dir, label, method] = p.split(':');
  return { dir: resolve(dir!), label: label ?? basename(dir!), method: method ?? 'gh-rt' };
});
const outDir = resolve(values.out);
mkdirSync(outDir, { recursive: true });
const files = readdirSync(inputs[0]!.dir).filter((f) => f.endsWith('.json') && f.includes('-'));
for (const file of files) {
  const sets = inputs.map(
    (input) => JSON.parse(readFileSync(join(input.dir, file), 'utf8')) as StoredSet,
  );
  const merged = {
    ...sets[0]!,
    referenceLast: true,
    ...(values.subtitle ? { subtitle: values.subtitle } : {}),
    methods: sets.flatMap((set, k) =>
      set.methods
        .filter((m) => m.id === inputs[k]!.method)
        .map((m) => ({ ...m, id: `run-${k}`, label: inputs[k]!.label, row: true })),
    ),
  };
  writeFileSync(join(outDir, file), JSON.stringify(merged));
  console.log(`  ${join(outDir, file)}`);
}
