# X1: after-fix evidence

Re-captures for the findings fixed in X1 (`docs/audits/design-review.md`). The "before" pictures
are in `docs/evidence/X0/` under the same screen names. Pictures are PNG, 375 px, 2x.

| Finding | Before (X0) | After (X1) |
| --- | --- | --- |
| 1 Site footer Teemo | `site/home-375-light-11.jpg` | `site/footer-375-{light,dark}.png`, `footer-1440-*` |
| 2, 3 Site header and hero | `site/home-375-light-01.jpg` | `site/hero-375-*.png`, `hero-1440-*` |
| 4 Loops at 200% | `app/03-loops-ready-200pct--*` | `app/03-loops-ready-200pct--*.png` |
| 5 Paywall | `app/09-paywall-*` | `app/09-paywall-open--*.png`, `09-paywall-200pct--*.png` |
| 6 Free Stats | `app/07-stats-locked--*` | `app/07-stats-locked--*.png` |
| 9 Summary nudge | `app/05-summary-nudge-walk3--*` | `app/05-summary-nudge-walk3--*.png` |
| 10, 11 Walks, Settings | `app/06-walks-200pct--*`, `08-settings-*` | `app/06-walks-200pct--*.png`, `08-settings-*.png` |

Specs: `capture-app.spec.ts` (copy to `apps/web/e2e/x1-capture.spec.ts`, run with `X1_ONLY=<regex>`,
see `X0/README.md`) and `capture-site.spec.ts` (its header says how). Added after the design review: `app/08-settings-delete*--dark/light.png` (Delete all data, normal
and 200%) and `app/04-walking-bin-label--*.png` (Nearest bin). Paywall order: the carousel is below the ticks.
