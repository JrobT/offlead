# T9 lessons

| Task | What went wrong / what we learned | Rule from now on |
| --- | --- | --- |
| T9 | `startPoint.ts` and `StartPoint.tsx` in one folder clashed on case-insensitive macOS (TS1261). | Never give two files in a folder names that differ only by case. |
| T9 | A single-select `ChipGroup` renders chips as `radio`, not `button`, and `getByRole('radio', { name: 'Steps' })` also matched the chip "8,000 steps". | Query chips as radios, and use `exact: true` when one label is a substring of another. |
| T9 | Adding controls to Walk changed the keyboard order the T7 shell test counted (gear, then tab bar). | When a screen gains focusable controls, re-run the shell spec and fix order assumptions. |
| T9 | Running other specs with `EVIDENCE_TASK` set copied their screenshots into this task's folder. | Run only your own spec for evidence, or delete the strays before committing. |
| T9 | The settings store (`useSettings`) doesn't republish after `updateSettings`, so Walk would show a stale last goal after coming back from loops. | Keep a module-level copy of what the screen just saved (`goal.ts`), or ask the Orchestrator to republish from `updateSettings`. |
