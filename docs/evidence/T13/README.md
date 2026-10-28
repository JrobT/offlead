# T13: off-route nudge and "Find a way home" (UI)

Built: `OffRouteNudge` (arrow, offer, loading, active, error), `useWayHome`
(`POST /route-home`), `lib/platform/haptics.ts`, `offRouteStrings.ts`, and the
`/dev/off-route` page. London fixtures only; no Worker or GPS is involved on the
dev page (the lookup is faked). The full walking flow is wired at merge (T12).

Screenshots come from `apps/web/e2e/j2-off-route.spec.ts`
(`PORT=5177 EVIDENCE_TASK=T13 pnpm --filter @offlead/web exec playwright test e2e/j2-off-route.spec.ts`).
Projects: `mobile-light` and `mobile-dark` (375 px wide), `mobile-reduced-motion`
(375 px), `desktop-light`. The `j2-offer-130` shots are at 130% text.

| State | Light 375 px | Dark 375 px |
| --- | --- | --- |
| Nudge: "Back this way" and the arrow (bearing 135, south-east) | ![](j2-nudge--mobile-light.png) | ![](j2-nudge--mobile-dark.png) |
| Offer: "Find a way home from here" | ![](j2-offer--mobile-light.png) | ![](j2-offer--mobile-dark.png) |
| Way home found | ![](j2-active--mobile-light.png) | ![](j2-active--mobile-dark.png) |
| Lookup failed, with retry | ![](j2-error--mobile-light.png) | ![](j2-error--mobile-dark.png) |
| Offer at 130% text | ![](j2-offer-130--mobile-light.png) | ![](j2-offer-130--mobile-dark.png) |

Reduced motion (`j2-*--mobile-reduced-motion.png`): the card appears without
sliding; the e2e checks its transform is none. Desktop shots: `j2-*--desktop-light.png`.

## Checked

- 41 e2e passes (44 listed, 3 skipped: the reduced-motion test runs on its own project):
  every state has zero axe violations (WCAG 2.2 AA) in light, dark and reduced motion, and
  nothing overflows at 130% text.
- The arrow was checked by eye at bearings 0 and 90 (it pointed 90 degrees off at first; see `lessons.md`).
- One haptic and one announcement per episode: unit tests plus the dev page's haptic counter.

## Worker acceptance (`/route-home`)

Already in place: Zod validation, 400 on bad or out-of-GB or over-50 km input,
a per-minute binding limit (20), an hourly D1 limit (60), the ORS budget, and a
privacy test over the success, failure, invalid and not-configured paths. Added one
test: coordinates stay out of logs and bodies on the rate-limited, busy (503),
invalid-value and outside-GB paths. No behaviour gap found.
