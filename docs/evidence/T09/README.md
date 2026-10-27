# T9: goal screen and start point

Captured with `EVIDENCE_TASK=T09 PORT=5174 pnpm test:e2e goal.spec.ts` in the
four projects (mobile-light, mobile-dark, mobile-reduced-motion,
desktop-light). Every file is `<name>--<project>.png`. Start points in tests
are a London fixture (Clapham Common); no personal location is used.

| File (prefix) | Shows | What I fixed after reviewing it |
| --- | --- | --- |
| `goal-initial` | Teemo slot, greeting, Time/Steps toggle, 20/40/60/Custom chips, nothing else (no form). Axe clean. | Nothing. |
| `goal-steps` | Steps selected: 3,000 / 5,000 / 8,000 / Custom. | Chips need the accessible name "5,000 steps" (the visible label is only the number). |
| `goal-custom-error` | Custom chip open, 500 minutes, inline "Pick between 5 and 180 minutes." | The button sat level with the label, not the input; nudged down to the input. |
| `goal-explainer` | First time: "Where are you starting from?" with Use my location / Type a postcode instead. | Focus moves to the primary button when it appears. |
| `goal-postcode` | Location refused: DESIGN.md §9 copy and the postcode field, focused. | Nothing. |
| `goal-postcode-error` | Invalid postcode: error border and the message under the field (dark shows the dark `error` token). | Nothing. |
| `goal-remembered` | After a reload the last goal (8,000 steps) is selected; nothing opens until a chip is tapped. | Nothing. |
| `goal-360` | 360 px wide: no sideways scroll; "Custom" wraps to a second row; postcode field and button fit. | Nothing. |

Not captured: Android. Videos and traces are in `apps/web/test-results/`
(git-ignored).

## Acceptance

- No form before choosing a goal: `goal-initial`, test "no form before a goal is chosen".
- Chip with location granted: one fix, then `LOOPS_PATH` with `LoopQuery` (`startSource: 'gps'`): e2e "location allowed".
- Refusal shows the postcode field with the §9 copy; invalid postcode shows an inline error: `goal-postcode`, `goal-postcode-error`.
- Valid postcode navigates with `startSource: 'postcode'`: e2e "a valid postcode opens the loops screen".
- Last goal persists across launches: `goal-remembered`, `goal.test.ts`.
