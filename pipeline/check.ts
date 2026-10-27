// Drop check for CI: compare a build's counts.json with the baseline fetched from R2.
//
//   tsx check.ts --counts out/counts.json --baseline baseline/counts-gb.json [--allow-no-baseline]
//
// Exit 1 if any category dropped by more than 20% (and 10+ features), or if
// there is no baseline and --allow-no-baseline wasn't given.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { checkDrops, formatTable, type Counts } from './lib/drop-check';

const args = process.argv.slice(2).filter((a) => a !== '--');
const get = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const countsPath = get('counts');
const baselinePath = get('baseline');
const allowNoBaseline = args.includes('--allow-no-baseline');
if (!countsPath || !baselinePath) {
  console.error(
    'usage: tsx check.ts --counts <counts.json> --baseline <counts.json> [--allow-no-baseline]',
  );
  process.exit(2);
}

const read = async (p: string) =>
  (JSON.parse(await readFile(p, 'utf8')) as { counts: Counts }).counts;
const current = await read(countsPath);
const baseline = existsSync(baselinePath) ? await read(baselinePath) : null;

if (!baseline) {
  console.log(formatTable(checkDrops(null, current)));
  if (!allowNoBaseline) {
    console.error(
      '\nFAILED: no baseline found in R2. Re-run with allow_no_baseline: true to publish the first build.',
    );
    process.exit(1);
  }
  console.log('\nNo baseline, allowed by --allow-no-baseline.');
  process.exit(0);
}

const rows = checkDrops(baseline, current);
console.log(formatTable(rows));
const failed = rows.filter((r) => r.failed);
if (failed.length) {
  console.error(
    `\nFAILED: ${failed.map((r) => `${r.category} ${(r.change! * 100).toFixed(1)}%`).join(', ')} (limit -20%).`,
  );
  process.exit(1);
}
console.log('\nOK: no category dropped by more than 20%.');
