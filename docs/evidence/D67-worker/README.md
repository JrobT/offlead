# D67 Worker: no personal data on the server

Decision 67 on the Worker (`apps/worker`): loops by ~500 m grid square, no
`/geocode` or `/route-home`, no IP or install hash anywhere, plain daily
tallies, a per-park daily report cap (security audit L-11), L-6, and review
N5 and N6. Everything here ran locally (`wrangler dev --local`, Miniflare
D1); nothing touched production.

| File                  | What it shows                                                                                                                                                                                                                                                                                                                                                                                       | Fixed after reviewing it                                                                                                                                                                       |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `curl-transcript.txt` | `wrangler dev` on 8788 with a stub openrouteservice: `/loops` with a `cell` (and the same square again from the cache), an old build's `start` refused, `/geocode` (GET, POST) and `/route-home` 404, two reports, an events batch, park scores; then every table and counter key in the local D1, the one start point the router saw (the square's centre), and the Worker's log lines with no square or position in them. | The first run printed whole loop bodies (the summariser choked on curl's status line): it now prints counts, seeds and `cached` only.                                                          |
| `abuse-run.txt`       | `scripts/abuse.ts` as one plain client against lowered global caps: each cap stops at its limit, the 21st report on one park is refused while another park is served, no D1 counter is keyed by a caller, the kill switches answer 503, and the ports are free afterwards.                                                                                                                         | Rewritten for decision 67 (no address or install rotation left to test); it now also asserts that no counter key is derived from a caller.                                                     |

## Checks

- `pnpm --filter @offlead/worker test`: 17 files, 505 tests.
- `pnpm --filter @offlead/worker typecheck`, `eslint apps/worker packages/core`,
  `pnpm --filter @offlead/core test`, `pnpm format:check`: clean.
- `apps/web` does not typecheck on this branch: the contract changed in
  `60f0e1f`, and another builder updates the app.

## What the D1 holds after decision 67

`events_daily` (day, event, dim, count, value_sum), `limit_counters` (global
`<scope>:<day>` counters, `reports-park:<day>:<park>` and
`loops-req:<HMAC of a random load id>` for 10 minutes), `offlead_reports`
(park, answer, day), `park_scores` (totals per park) and `parks` (the
pipeline's list). Nothing holds an IP address, an install hash, or anything
computed from either; migration `0008_no_personal_data.sql` removes what the
old Worker left (tested in `apps/worker/test/migrations.test.ts`).
