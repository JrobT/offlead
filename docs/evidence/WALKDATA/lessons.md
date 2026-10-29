# WALKDATA lessons

| Date | What went wrong / what we learned | Rule from now on |
| --- | --- | --- |
| 2026-10-29 | Decision 58 says "index `walks.recording`", but IndexedDB can't index a boolean: the index would have been silently empty, and `where('recording').equals(true)` throws. | Check that a field's values are valid IndexedDB keys before indexing it. Store an indexable value (here `1`) below Dexie and map it back on read, and test the index from the raw rows. |
| 2026-10-29 | Moving pauses onto the fix clock alone was not enough: `summariseWalk` clips pauses to `[startedAt, endedAt]`, which are on the page clock, so a 10-minute skew would have clipped a whole pause away. | When one time field changes clock, list every comparison it takes part in (here the journal fold, the summary's clip, the timer and the notification) and move each one, with a skewed-clock test for each. |
| 2026-10-29 | A clock offset taken from the latest fix is wrong after a screen-off batch or a journal replay: those fixes arrive late. | Latency only lowers a reading, so keep the highest recent one, and ignore fixes no newer than one already seen. |
| 2026-10-29 | A Dexie middleware added with `db.use()` after the database had opened never ran, so a byte meter read 0. | Register DBCore middleware before the first query. |
| 2026-10-29 | The walking screen doesn't load at 60f0e1f: `useWayHome.ts` imports a schema api.ts removed. A foreign break can block a builder's e2e. | Run the e2e with a temporary local shim of the foreign import, restore it, and check `git diff` on that file is empty before committing. |
