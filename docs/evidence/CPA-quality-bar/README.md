# Checkpoint A decision 1 · Quality bar applied (fixtures mode)

| File | Shows | Review notes |
| --- | --- | --- |
| `greenwich-park-20min.jpg` | Greenwich 20 min after the bar: only the 42%-green loop through Greenwich Park is shown; the 13%, 3% and 0% street loops are hidden with their reasons | Shortfall first said `too_similar`, but 3 loops were hidden by the bar and only 1 was a duplicate. Fixed: the reason now names whichever cause hid more (quality wins a tie); test added. |
| `clapham-common-40min.jpg` | Clapham 40 min: 2 loops shown | OK |

**Fixtures summary with the bar:**
- Median pick green rose from 0.29 to 0.37.
- 4 of 20 sets returned no loops (Clapham 20 min, Hampstead 20 min,
  Wandsworth 20 min, Greenwich 5,000 steps), and 8 returned 1–2.
- **Consequence:** T10 requires one top-up request with fresh seeds before
  showing fewer, plus a designed "no good loops" state (DESIGN.md copy
  added).
- **Caveat:** fixtures use only 6 synthetic candidates per set. The live run
  with real openrouteservice loops is the real test.
