# Lessons: T3b

| Date | Task | What went wrong / what we learned | Rule from now on |
| --- | --- | --- | --- |
| 2026-10-28 | T3b | The first run stopped at "Java 21 is required, found unknown": my `sed` for the version took the text after the *last* quote of `openjdk version "21.0.13.0.2" 2026-10-22`, which is empty. | Test a version parser against the real `java -version` output before trusting it; anchor on the first quote. |
| 2026-10-28 | T3b | A swap of the `current` link with `ln -sfn` is not atomic, and `mv -T` is GNU only. | Replace a symlink with `rename(2)` (`perl -e 'rename ...'`), which works on macOS and Linux. |
| 2026-10-28 | T3b | The brief gave two ports, but the build's smoke test and the live server each need a pair. | The smoke test runs only while the live server is stopped or on other ports; give `SMOKE_PORT` as a setting, and test restart, rollback and prune on a tiny region (Isle of Man, 5 MB: 20 s) rather than London (13 min). |
| 2026-10-28 | T3b | A test `RESTART_CMD` that backgrounded the server without redirecting its output kept a pipe to `grep` open, so the command hung until the server died. | A restart hook must redirect stdout and stderr of what it leaves running. |
| 2026-10-28 | T3b | A 401 or 403 from the proxy (rotated or wrong token) is a 4xx, so it does not open the GraphHopper breaker: each `/loops` spends its 6 to 12 GraphHopper calls on refusals before ORS answers. | Run `check-endpoint.sh` after every token change; consider counting 401 and 403 as failures in `loops.ts`. |
