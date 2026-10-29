# D67: Sentry off, postcode lookup direct (decision 67)

Branch `worktree-agent-ac8558d38f536cfe0`. Web app only; no Worker, legal or way-home changes.

| File | What it shows | Fixed after reviewing it |
| --- | --- | --- |
| `dist-csp-line.txt` | The built `dist/_headers` CSP. `connect-src` is `'self'`, OpenFreeMap, `https://api.postcodes.io` and the Worker; no Sentry host. | The first run had no postcodes.io origin until `POSTCODE_ORIGINS` was added. |
| `dist-sentry-grep.txt` | `grep` over `dist/`: no SDK, DSN, ingest host or init code. The only matches are the privacy-policy prose (legal builder's `src/legal/content.ts`). | - |
| `postcode-search-filled-375-light.png`, `-dark.png` | The goal screen at 375 px with `sw1a 1aa` typed (lower case; it is normalised before the request). | - |
| `postcode-search-unknown-375-light.png`, `-dark.png` | A well-formed but unknown postcode (`ZZ9 9ZZ`, mocked 404 from `api.postcodes.io`): the inline "doesn't look like a UK postcode" error, field marked invalid. Dark is genuinely dark. | The 375 px set replaced the Pixel 7 (412 px) set; a success screenshot was dropped because the loops screen it opens was still blank (map loading). |
| `goal-postcode-filled--mobile-*.png`, `goal-postcode-error--mobile-*.png` | The same states from `e2e/goal.spec.ts` at Pixel 7 width. | - |

Mocks only: `page.route('https://api.postcodes.io/postcodes/**')`. The postcode is the public landmark SW1A 1AA (Buckingham Palace); no personal postcode appears.

## Behaviour mirrored from the Worker's `/geocode`

- Normalisation and validation: same regex, same 16-character limit, `GIR 0AA` accepted; full postcodes only (the Worker never accepted outcodes). A malformed postcode is refused before any request.
- Label: postcodes.io's `result.postcode` (now returned as `label`).
- Terminated postcode (null position): "invalid", as the Worker's 404.
- 404: invalid. 429: busy. Other non-2xx and a malformed answer: plain error ("couldn't look that postcode up"). Network failure, timeout (10 s) or the phone offline: offline.
- `GET https://api.postcodes.io/postcodes/<encodeURIComponent(compact postcode)>`, no custom headers (so no CORS preflight). Verified with curl: `access-control-allow-origin: *`, also for `Origin: https://localhost` (the Android WebView origin). `capacitor.config.ts` has no host allowlist and the manifest has no network security config, so no native change is needed.
- zod is no longer fetched for the lookup (hand-checked answer shape).

## Gate

- `eslint apps/web --max-warnings=0` and `pnpm format:check`: clean. (`pnpm --filter @offlead/web lint` is not a script in this repo; it resolves to a system binary.)
- `vitest`: the files I own pass. Remaining failures belong to other builders (see the report).
- e2e: `e2e/goal.spec.ts -g postcode`, mobile-light and mobile-dark, 10/10; `A11Y_AUDIT=1 e2e/a11y-audit.spec.ts -g Postcode`, mobile-light, 2/2.
- `bundleBudget.test.ts` and `production-build.test.ts` pass (10/10) when `useWayHome.ts` builds; with the branch as committed, they fail on the way-home builder's missing `RouteHomeResponseSchema` export.
