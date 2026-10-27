# Lessons (RIG)

| Date | Task | What went wrong / what we learned | Rule from now on |
| --- | --- | --- | --- |
| 2026-10-27 | RIG | `router-setup.sh` writes under `<checkout>/pipeline/out/tools`, which a worktree lacks (git-ignored). The first run made an empty directory there, so `areas.java` could not find the jar's classes. | `device-rig.sh` links the worktree's `pipeline/out` to the main checkout's. Remove a stray real `pipeline/out` in a worktree before running. Delete the symlink before committing (the `pipeline/out/` ignore rule matches directories, not links). |
| 2026-10-27 | RIG | Capacitor's Android origin is `https://localhost`, so `http://localhost:<port>` is cleartext from an https page. | Debug-only `src/debug` manifest overlay with a network security config; never touch main or release. The debug config was added up front and the build was not re-tested without it. |
| 2026-10-27 | RIG | A cold-booted emulator's `monkey` launch did not leave the app running. | Start with `am start -n app.offlead/.MainActivity`, then take the CDP socket from `/proc/net/unix`. |
| 2026-10-27 | RIG | Wrangler needs `LIMITS_SECRET` for `/loops`; `.dev.vars` only holds the ORS key. | The rig passes dev-only placeholder secrets with `--var`. |
| 2026-10-27 | RIG | Naming graph files after the region would leak the founder's area into paths and logs. | Name by a hash of the extract URL. |
