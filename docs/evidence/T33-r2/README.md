# T33 (R2 part): read path and spend guards

The read path, its guards and the costs are in
[`docs/audits/spend.md`](../../audits/spend.md). The kill switches are in
[`docs/runbook.md`](../../runbook.md).

## Local end-to-end run, 2026-10-28

**Setup.** Nothing touched the real account:

- `wrangler dev` on port 8793, with `--persist-to` a scratch folder. Every
  binding it printed was `local`.
- Local D1 migrations were applied.
- The real local build `pins-gb.pmtiles` (6.4 MB, 25,843 tiles) was put into
  **local** R2 with `wrangler r2 object put … --local`.

**Test.** The `pmtiles` 4.5.0 client read the file through
`http://localhost:8793/data/pins-gb.pmtiles` with Origin
`http://localhost:5179`. It read the header, a z14 tile and a z12 tile, twice,
with a fresh client each time.

**Results.**

| Request | Round 1 | Round 2 |
| --- | --- | --- |
| `bytes=0-16383` (header) | 206 MISS, `r2Reads` 2 (head + get) | 206 HIT, `r2Reads` 0 |
| 4 directory and tile ranges | 206 MISS, `r2Reads` 1 each | 206 HIT, `r2Reads` 0 |

- Every response carried `Access-Control-Allow-Origin` for the app's origin
  and exposed `ETag` and `Content-Range`.
- Both rounds decoded the same tiles: z14 was 83 bytes and z12 was
  8,942 bytes.
- **Refusals** did 0 R2 reads each:

  | Request | Answer |
  | --- | --- |
  | No Range header | 400 |
  | `counts-gb.json` | 404 |
  | Foreign Origin | 403 |
  | Range past the end | 416 with `Content-Range: bytes */6441735` |

- The server was stopped by its PIDs afterwards.

## Tests

- `apps/worker/test/data.test.ts`: 41 tests, using the local R2 from
  `wrangler.toml`, wrapped to count every R2 call. They cover:
  - the kill switch, the allow-list, range parsing, CORS and the limiter;
  - the per-IP and global daily budgets, and failing closed;
  - cache hits doing 0 R2 calls, ETag changes after a new build, and logs
    without IPs.
- `pipeline/lib/publish-guard.test.ts`: the publish guard, covering unknown
  files, size caps, missing and empty files, and the total cap.
