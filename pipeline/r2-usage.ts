/**
 * Month-to-date R2 use against half of the free tier (lib/r2-usage.ts). Run
 * daily by .github/workflows/r2-usage.yml; exit 1 (GitHub emails the owner)
 * when any measure is at 50% or more, or when the query fails.
 *
 *   CLOUDFLARE_ANALYTICS_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \
 *     pnpm --filter @offlead/pipeline exec tsx r2-usage.ts
 *
 * The token needs only "Account Analytics: Read". Nothing here touches R2.
 */
import { appendFileSync } from 'node:fs';
import {
  ALERT_SHARE,
  judge,
  monthToDate,
  R2_USAGE_QUERY,
  summarise,
  type R2UsageResponse,
} from './lib/r2-usage';

const token = process.env.CLOUDFLARE_ANALYTICS_TOKEN;
const accountTag = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!token || !accountTag) {
  console.error('Set CLOUDFLARE_ANALYTICS_TOKEN and CLOUDFLARE_ACCOUNT_ID.');
  process.exit(2);
}

const { start, end } = monthToDate(new Date());
const res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: R2_USAGE_QUERY, variables: { accountTag, start, end } }),
});
if (!res.ok) {
  console.error(`::error title=R2 usage::GraphQL answered ${res.status}`);
  process.exit(1);
}
let lines;
let usage;
try {
  usage = summarise((await res.json()) as R2UsageResponse);
  lines = judge(usage);
} catch (err) {
  console.error(`::error title=R2 usage::${(err as Error).message}`);
  process.exit(1);
}

const pct = (n: number) => `${(n * 100).toFixed(2)}%`;
const table = [
  `R2 use ${start} to ${end} (UTC), whole account, against the free tier (alert at ${pct(ALERT_SHARE)}):`,
  '',
  '| Measure | Used | Free a month | Share |',
  '| --- | ---: | ---: | ---: |',
  ...lines.map(
    (l) => `| ${l.name} | ${l.used} | ${l.free} | ${pct(l.share)}${l.over ? ' (over)' : ''} |`,
  ),
  '',
  `Per bucket: ${
    Object.entries(usage.byBucket)
      .map(([b, n]) => `${b} A ${n.A} B ${n.B}`)
      .join(', ') || 'no operations'
  }`,
];
console.log(table.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table.join('\n')}\n`);

const over = lines.filter((l) => l.over);
if (over.length) {
  for (const l of over) {
    console.error(
      `::error title=R2 usage over half the free tier::${l.name}: ${l.used} of ${l.free} free (${pct(l.share)}). See docs/runbook.md "If a bill or an alert arrives".`,
    );
  }
  process.exit(1);
}
console.log('OK: every measure is under half of the free tier.');
