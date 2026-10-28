# T23: dog pins and the off-lead estimate in the app

Everything here ran against local files. The dog-data PMTiles in the specs are built in memory
(`apps/web/src/lib/dogData/fixture.ts`) and served by the page's own routes; a guard route aborts
any request to R2's own hosts and the spec fails if there is one. R2 was never read, listed or
written.

| File | What it shows |
| --- | --- |
| `pins-light--mobile-light.png` | Three loops on Clapham Common through the real loops hook (Worker stubbed). The first card says "2 dog spots"; the dog bin pin sits on the loop's bottom edge. |
| `pins-dark--mobile-light.png` | The same screen after the system theme flips to dark: the pins are drawn again in the dark tokens. |
| `pins-paris-not-mapped--mobile-light.png` | A start in Paris: loops render, the card says "Dog spots aren't mapped here yet. Loops still work.", no pins drawn, no console error. |

Run: `PORT=5178 EVIDENCE_TASK=T23 pnpm --filter @offlead/web exec playwright test e2e/pins.spec.ts --project=mobile-light`

## C8, small detours (self-touch counts only)

`pipeline/spikes/c8-home-loops.ts` over the saved home candidates, 20, 40 and 60 minutes, a first
load and two shuffles each:

| | Loops shown | Self-touches in them | Loops with at least one |
| --- | ---: | ---: | ---: |
| Before | 18 | 16 | 11 |
| After | 18 | 13 | 9 |

The same loops are picked each time (one 60-minute shuffle swaps the order of two). Three
detours were cut from two loops, shortening them by about 250 m and 540 m. All three are the shape
the founder called a pointless little loop: a short stem with a small loop at its end, walked in
and back out. The other self-touches stay: their loops are 300 m or longer, or they are folds on a
dead end.
