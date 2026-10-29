# GraphHopper service (T3b)

The self-hosted router behind the Worker's `POST /loops` (SPEC decision 45).
This folder is everything that runs it. **The host is chosen: Oracle Cloud
Infrastructure, Always Free tier, region UK London (`uk-london-1`), since
2026-10-29 (SPEC decision 69).** It is one Ampere A1 VM (4 OCPU, 24 GB, 100 GB
disk, Ubuntu 22.04) running `deploy/docker-compose.yml`. "Deploy" below keeps
the guide for Oracle (A) and for the paid-VPS alternative (B), which both start
from the same image. The sections after this table that talk about "the host"
apply to Oracle now.

- [Oracle: the chosen host](#oracle-the-chosen-host-2026-10-29-decision-69)
  has the hostname approach, the guardrails and how to move to your own domain.

| File                           | What it is                                                                                                                                                              |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Dockerfile`                   | Multi-arch (amd64 and arm64) image: Java 21, the pinned jar, the config, the models, `osmium`. No graph inside.                                                         |
| `jar.env`                      | The one place the jar is pinned (version, SHA-256, URL). A pipeline test keeps it equal to `pipeline/spikes/router-setup.sh`.                                           |
| `build-graph.sh`               | The weekly UK build: download, build the four areas, import, smoke-test, swap atomically, restart, roll back on failure.                                                |
| `serve.sh`, `entrypoint.sh`    | Run the server on the current graph; the image entrypoint (`serve` or `build-graph`).                                                                                   |
| `common.sh`                    | Shared shell helpers (Java check, jar download and checksum, health wait).                                                                                              |
| `deploy/docker-compose.yml`    | GraphHopper plus a Caddy proxy (TLS and the token). Only the proxy publishes ports.                                                                                     |
| `deploy/Caddyfile`             | The private endpoint: bearer token on `POST /route`, `GET /health` open, everything else 404, no access log.                                                            |
| `deploy/update.sh`             | The weekly update for compose: build (stopping the server first if both do not fit in memory), restart, wait healthy, roll back if not.                                 |
| `deploy/deploy.env.example`    | The settings the compose file and `update.sh` need (domain, token, the server's and the build's memory). Copy to `.env`; never commit it.                               |
| `check-endpoint.sh`            | Proves a deployed endpoint is private (401 without the token, 404 for other paths, 200 round trip with it).                                                             |
| `config.yml`                   | GraphHopper 11.1 config: one profile, `foot_green_tuned` (the Worker's only one; `foot_green` and `foot` were dropped for the UK import); quiet logging; no access log. |
| `models/foot-green-tuned.json` | `foot_green` plus paths by water x 2.2 and housing estates x 0.45. Copy of `pipeline/spikes/graphhopper/foot-green-tuned.json`.                                         |

A Worker test (`apps/worker/test/loops.test.ts`, "GraphHopper tuning delta")
fails if the model here drifts from the spike's, or if the Worker's
`graphhopper-delta.json` stops being the tuned model's last two rules.
`pipeline/spikes/graphhopper-service.test.ts` fails if the jar pin, the UK
extract URL, the osmium filters, the Docker context or the proxy's privacy
rules drift.

## What the Worker asks for

`POST /route` with `profile: foot_green_tuned`, `algorithm: round_trip`,
`round_trip.points: 4`, `headings: [(seed x 137.5) mod 360]`,
`round_trip.distance` = target x 0.75 (an overshoot of 4/3, docs/evidence/GH-CAL), `ch.disable: true`, and
`details: [road_class, road_environment]`. The server therefore needs:

- **no CH or LM** (flexible mode: `round_trip` and custom models need it);
- the **`road_class` encoded value** (the Worker's way kinds come from it,
  lower case in the response) and `footway`, `hike_rating`, `foot_*`, which
  the models use;
- **no `surface`**: it is not in the graph, and GraphHopper answers 400 for
  a detail it does not have;
- the four custom areas (`green`, `busy`, `water`, `residential`). The import
  fails without them, and so does the server.

## Packaging

```sh
# from the repo root; the context is the repo so the areas tool is included
docker build -f services/graphhopper/Dockerfile -t offlead-graphhopper .
```

- **What is in it:** Temurin 21 JRE (Ubuntu 22.04), `graphhopper-web-11.1.jar`
  (downloaded in the build and **checked against the pinned SHA-256**; the
  build fails on a mismatch), `config.yml`, `models/`, the areas tool compiled
  from `pipeline/spikes/graphhopper/areas.java`, `osmium-tool` and the scripts.
  Runs as a non-root user; `/data` is the only writable place (a volume).
- **Where the graph is:** `/data/current` is a link to
  `/data/releases/<UTC stamp>/{graph,areas}`. The image has none; the first
  `build-graph` makes it.
- **Ports:** the API listens on 8989 inside the container (`0.0.0.0`, so the
  proxy can reach it) and the admin port 8990 stays on the loopback. **Never
  publish 8989**: GraphHopper has no TLS and no token.
- **Health:** `HEALTHCHECK` calls `/health`. The container exits on an
  out-of-memory error so `restart: unless-stopped` brings it back.
- **Base images** are pinned by version. Pin by digest as well after the first
  pull (`docker buildx imagetools inspect eclipse-temurin:21.0.12_8-jre-jammy`),
  and bump them when Temurin ships a security update.
- **Not built here:** the build machine had no Docker, so the image was not
  built or run in this task. Its pieces were each run (`docs/evidence/T3b/`): the
  jar download and pin, the areas tool compiled to classes, and the scripts in
  the image's directory layout, on Java 21. The first `docker build` is the first
  time the Dockerfile itself runs; fix anything it shows and note it in the lessons.

### Memory and disk

The JVM heap holds the whole graph (`graph.dataaccess.default_type: RAM_STORE`)
and the custom areas, so RAM, not disk, is the limit.

| What                     | Setting                                               | Measured or estimated                                                                                                                                                                                                                                                                                                                     |
| ------------------------ | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Serving Greater London   | `GH_XMX=3g`                                           | Measured: graph 71 MB on disk, about 1.6 GB resident after a few requests.                                                                                                                                                                                                                                                                |
| Serving the UK           | `GH_JAVA_OPTS=-Xmx14g -Xms6g ...`, `GH_MEM_LIMIT=16g` | **Not servable yet, measured 2026-10-29.** Starts in 40 s with about 11 GB of heap in use, 14.8 GB resident. One round trip takes 27 s, and 8 at once ran out of a 14g heap (and of 32g): GraphHopper 11.1 writes every area as text (1 GB) and builds its indexes again for each request. See docs/evidence/GH-WEEKLY, "Serving the UK". |
| Importing Greater London | `IMPORT_XMX=3g`                                       | Measured: 123 MB extract, 181 s with one profile (272 s with three), peak 1.8 GB resident.                                                                                                                                                                                                                                                |
| UK areas                 | `AREAS_XMX=12g`                                       | **Measured** (GB extract, docs/evidence/GH-WEEKLY): green 6 min, busy 3, residential 2, water 27 min at 8g (GC-bound; 11 min at 12g for the 10 m variant), run side by side on a loaded Mac. 35.3 M vertices (50.4 M before the 5 m / 1,000 m2 defaults), 7.5 GB of heap once GraphHopper prepares them (9.9 GB before).                  |
| Importing the UK         | `IMPORT_XMX=16g`                                      | **Measured** (one profile, 5 m areas): finished in 66 min, at most 13.1 GB of heap in use, 16.0 GB resident. The subnetwork step took 57 min of it, on one thread (GraphHopper runs one job per profile, so `prepare.subnetworks.threads: 4` does not split it). Expect about twice the time on the A1.                                   |
| The smoke server         | `SMOKE_XMX=14g`                                       | The UK graph needs about 11 GB before its first request; its one round trip takes about 30 s, so the smoke test waits up to 5 minutes.                                                                                                                                                                                                    |
| The build's container    | `GH_BUILD_MEM_LIMIT=21g`                              | Areas, import and the smoke server run one after another, so the largest heap plus room. With the live server's 16g it does not fit in 23 GB, so `update.sh` stops the server for the build (`BUILD_STOPS_SERVER=auto`).                                                                                                                  |
| Disk for a UK build      | `MIN_FREE_GB=20`                                      | Extract 2.3 GB, GeoJSON exports up to 1.3 GB each (deleted after each area), the areas 1.0 GB, the graph 1.1 GB, and the previous release kept for a rollback.                                                                                                                                                                            |

**The first UK build (2026-10-29) failed**: with `AREAS_XMX=8g` the areas tool
ran out of heap reading the green file whole, and a retry with 18g sat in the
green union for over an hour. The tool now streams its input and builds each
area a 0.02 degree cell at a time (docs/evidence/GH-WEEKLY has the measurements
and the proof that the areas and the routes are the same). With one profile
and lighter areas (green, water and residential simplified at 5 m, pieces
under 1,000 m2 dropped) **the UK import finishes in 16g** (66 min on a Mac).
**The UK server does not work yet**: GraphHopper 11.1 turns every area into
WKT text and rebuilds its point-in-polygon indexes for every request, so a UK
round trip costs 27 s and several GB of heap whatever the live heap
(docs/evidence/GH-WEEKLY, "Serving the UK"). Lighter areas only scale this
down (10 m and 2,000 m2: 21 s); the fix is to stop testing areas at request
time (a decision, proposed there).

On the 24 GB box the live server (16g) and the build (21g) do not fit together,
so the weekly update stops GraphHopper while it builds and starts it again
afterwards, a failed build included; the Worker uses openrouteservice
meanwhile. On a bigger box, or with a smaller live heap, `update.sh` keeps the
server up by itself when `GH_MEM_LIMIT + GH_BUILD_MEM_LIMIT + HOST_RESERVE`
fits. Measure each real run on the host with `/usr/bin/time -v` or
`docker stats` and adjust `.env`.

## The weekly graph build

`build-graph.sh` (run as `docker run --rm -v gh-data:/data offlead-graphhopper build-graph`,
or `services/graphhopper/build-graph.sh` on a host with Java 21 and
`osmium-tool`). Geofabrik replaces its extracts daily, so the build runs
**weekly** (the same cadence as the dog-pin tiles).

1. **Download** the UK extract (`pipeline/regions.json` "gb") and check its
   published `.md5`. `--region europe/united-kingdom/england/greater-london`
   builds a small region for tests.
2. **Build the four areas** into `releases/<stamp>.building/areas` (the same
   osmium filters as `pipeline/spikes/router-setup.sh`), exported as GeoJSON
   lines and built a grid cell at a time, so memory stays well under 8 GB for
   the UK. Green, water and residential are simplified at 5 m and lose
   polygons under 1,000 m2 (`AREA_SIMPLIFY_M`, `AREA_MIN_M2`); busy roads keep
   about 1.5 m.
3. **Import** into `releases/<stamp>.building/graph`. It never touches the live
   graph: an import deletes its target first.
4. **Smoke-test**: start a second server on the new graph (port 18989; change
   it with `SMOKE_PORT`), ask for one round trip in the Worker's own request
   shape from a fixed public landmark (Trafalgar Square, inside the UK and
   London extracts; set `SMOKE_POINT` for other regions), and stop it.
5. **Swap**: rename to `releases/<stamp>`, then replace the `current` link with
   `rename(2)`, so a server starting at any moment sees the old graph or the new
   one, never half of one.
6. **Restart and check** when `RESTART_CMD` and `HEALTH_URL` are set: run the
   command, poll `/health`, and **roll the link back** if it never answers.
   (`deploy/update.sh` does the same for compose.)
7. **Prune** to `KEEP_RELEASES` (default 2: the new one and the previous one).

`build-graph.sh --rollback` points `current` back at the previous release by
hand. A failed build leaves the live graph alone and removes its own half-built
directory (the import log is kept as `last-failed-import.log`). A lock stops
two builds at once: `flock` on `/data/.build.flock`, which the kernel releases
however a build ends (a pid file could not tell a killed container build from a
live one: both are PID 1). The script prints stages and sizes, never a request or a
coordinate other than the fixed smoke point.

A running server keeps its graph in RAM, so a new release is used from the next
restart (3 to 4 s on London; the UK is slower, unmeasured). In that gap `/health`
fails and the Worker falls back to ORS.

### Scheduling it (no CI file here)

Simplest is a timer on the host, which needs no secrets in GitHub:

```cron
# Sundays 03:00 UTC (Geofabrik has the day's extract by then). The VM's clock is
# UTC (check with timedatectl). flock skips a run while the last one still runs.
0 3 * * 0  cd /opt/offlead/services/graphhopper/deploy && flock -n /tmp/gh-update.lock ./update.sh >> /var/log/gh-update.log 2>&1
```

`update.sh` reads its memory settings from `deploy/.env` (`deploy.env.example`
has the values for the 24 GB box), stops GraphHopper during the build when the
server and the build do not fit together, and always starts it again. The
Sunday-night gap is the build's length (expect over an hour for the UK on the
A1); the Worker uses openrouteservice meanwhile.

**Proposal for the founder (a CI edit is ask-first, so it is not added):** a
workflow that runs the same command over SSH, for a log and a failure email in
GitHub. It needs two repository secrets, `GH_HOST` and `GH_SSH_KEY` (a key that
may only run `update.sh`, set with `command="..."` in `authorized_keys`).

```yaml
name: graphhopper-weekly-graph
on:
  schedule: [{ cron: '0 3 * * 0' }]
  workflow_dispatch:
jobs:
  update:
    runs-on: ubuntu-latest
    timeout-minutes: 120
    steps:
      - name: Run the update on the GraphHopper host
        run: |
          install -m 600 /dev/null key && printf '%s\n' "$GH_SSH_KEY" > key
          ssh -i key -o StrictHostKeyChecking=accept-new "deploy@$GH_HOST" ./update.sh
        env:
          GH_HOST: ${{ secrets.GH_HOST }}
          GH_SSH_KEY: ${{ secrets.GH_SSH_KEY }}
```

(Building the graph on the runner instead would need the graph moved to the
host, about 1 GB a week, and R2 must not be used for it: the R2 spend rules in
`tasks/plan.md` apply.)

## The private endpoint

GraphHopper checks neither TLS nor a token, so it is never exposed itself.

**The Worker.** `GRAPHHOPPER_URL` (must be `https`, or localhost) and the
optional secret `GRAPHHOPPER_TOKEN`: when set, every GraphHopper call (loops) carries `Authorization: Bearer <token>` (whitespace around the
secret is trimmed; a blank one sends no header). ORS keeps its own key in its
own header and never sees this token. Set both as Worker secrets
(`wrangler secret put GRAPHHOPPER_URL`, `GRAPHHOPPER_TOKEN`; the URL is a
secret because it names the server). Tests: `apps/worker/test/graphhopper-private.test.ts`
and the GraphHopper cases in `loops.test.ts`.

**The server side** is `deploy/Caddyfile` in front of the container:

| Request                       | Answer                                           |
| ----------------------------- | ------------------------------------------------ |
| `POST /route` with the token  | proxied to GraphHopper (body capped at 64 KB)    |
| `POST /route`, no/wrong token | `401`                                            |
| `GET /health`                 | proxied (it only says `OK`), for a monitor       |
| anything else                 | `404` (`/info`, `/`, `/maps`, the admin port...) |

TLS is Let's Encrypt for `GH_DOMAIN`: today the `<ip>.sslip.io` name (see
"Oracle: the chosen host"), later a name on our own domain. The `Authorization` header is not passed
on. There is no access log. Together with `config.yml` (both loggers that would
hold coordinates at WARN, no request log) nothing the Worker sends is stored.

**Check it after every deploy** (this is the only test of the Caddyfile: no
Caddy or Docker was available to run it in this task):

```sh
services/graphhopper/check-endpoint.sh https://gh.example.com "$GRAPHHOPPER_TOKEN"
```

**Generate and rotate the token** with `openssl rand -hex 32` (hex only: the
proxy compares the header as plain text). To rotate: put the new value in
`deploy/.env`, `docker compose up -d caddy`, then
`wrangler secret put GRAPHHOPPER_TOKEN`. Between those two steps the proxy
answers 401 and the Worker falls back to ORS, so do them one after the other.

**Network.** Open only 80 and 443 (and 22 from your own address). The
alternative, a Cloudflare Tunnel (`cloudflared`) to a hostname, opens no inbound
port at all; it is not built here, and keeps the same Caddy rules or a Cloudflare
Access policy.

## Health check and the ORS fallback

- **Health:** `GET /health` returns `OK` (also what the container's
  `HEALTHCHECK` and `update.sh` use). Point an uptime monitor at
  `https://<domain>/health`. `GET /info` (not exposed) shows `data_date`, the
  age of the OSM data, to alert on a stale graph.
- **Fallback:** the Worker asks GraphHopper first and ORS when GraphHopper
  fails. `apps/worker/test/graphhopper-private.test.ts` checks it for a
  refused token (401, 403), a path rule (404), a down proxy or box (502, 503,
  504, 530), a refused connection, and an HTML error page with status 200, for
  `/loops`; `loops.test.ts` also covers a 500, an empty
  result, the 7 s timeout (10 s for the whole request) and the circuit breaker. A server-side outage (5xx,
  network, timeout) opens the GraphHopper breaker for 30 s so requests do not
  each wait for the timeout; ORS is capped at 4 calls per `/loops` while it
  is the fallback.
- **A refused token** (401 or 403 from the proxy: `GRAPHHOPPER_TOKEN` wrong
  or rotated) opens the GraphHopper breaker for 5 minutes, in `/loops`,
  and aborts the rest of that fan-out, so requests go straight
  to ORS instead of spending 6 to 12 calls on 401s. Other 4xx (such as "point
  outside the graph") still never open it. `wrangler secret put` deploys a
  new Worker version, so a corrected token is used at once. Still check
  `check-endpoint.sh` after a token change: until it passes, loops come from
  ORS and use its daily budget.

## Deploy

Both options run the same compose file. Oracle is deployed (above). Each
assumes a DNS name for the server: today the free `<ip>.sslip.io` name, later
a subdomain of a domain we own, with an `A` record to the server's address.

|                   | Oracle Always Free (Ampere A1 ARM)                                                                                                             | Small VPS (x86 or ARM, 4 to 8 GB)                                                                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Cost**          | **Free** (£0): up to 4 OCPU and 24 GB RAM, 200 GB block storage, 10 TB outbound a month. A card is needed to sign up.                          | About **€9 to 11 a month** (the plan's figure for an 8 GB class server; check the provider's price page on the day). |
| **Size for this** | 2 OCPU and 8 GB is plenty; 4 OCPU and 24 GB leaves room to import beside the server.                                                           | 4 GB serves; **8 GB** also imports without stopping the server.                                                      |
| **Main risk**     | Idle Always Free instances can be reclaimed, and the A1 shape is often "out of capacity" in a popular region. A busy router may not look idle. | None beyond the monthly cost.                                                                                        |
| **Privacy**       | Same: token plus firewall.                                                                                                                     | Same.                                                                                                                |

### Oracle: the chosen host (2026-10-29, decision 69)

| Item         | Value                                                                                                                                                    |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where        | Oracle Cloud Infrastructure, tenancy `ProperApps`, region UK London (`uk-london-1`). One `VM.Standard.A1.Flex`: 4 OCPU, 24 GB, 100 GB disk, Ubuntu 22.04 |
| What runs    | `deploy/docker-compose.yml`: GraphHopper and Caddy (TLS from Let's Encrypt, the bearer token, no access log); GraphHopper loggers at WARN                |
| Access       | SSH only, from the owner's Mac's address, with the key `~/.ssh/offlead-gh`. Never commit the key, the server's IP address or the token                   |
| Worker       | `GRAPHHOPPER_URL` and `GRAPHHOPPER_TOKEN` (Worker secrets); the Worker falls back to openrouteservice when the server is down                            |
| Weekly graph | A cron line on the VM runs `deploy/update.sh` on Sundays at 03:00 UTC (the line under "Scheduling it")                                                   |

**The hostname: a free sslip.io name, until there is a domain.** The app has no
domain yet, and Let's Encrypt needs a DNS name, not a bare IP address. sslip.io
is a public DNS service whose names carry the address: `<ip-with-dashes>.sslip.io`
resolves to that IP (written `<ip>.sslip.io` in tracked files; the real name
and IP are never committed). Why this is acceptable:

- Only Cloudflare's Worker resolves and calls the name. A walker's phone talks
  to the Worker, never to this server, so sslip.io's DNS sees lookups from
  Cloudflare, never from walkers.
- The name carries no secret. The token, not the name, is what keeps the
  endpoint private (`GRAPHHOPPER_URL` is still a Worker secret).
- Let's Encrypt issues a certificate for it like any other name. The name is
  visible in public certificate logs, which is harmless for the same reason.

Its weakness is that sslip.io is a third-party service we do not control: if it
failed, the name would stop resolving and the Worker would use openrouteservice
until the hostname moved. That is why it is a stop-gap. Move to a hostname on
our own domain after release.

**Move to an own domain later** (the plan's post-release item):

1. At the domain's DNS, add an `A` record for a name such as `gh.<domain>` to
   the server's public IP (no proxy: Caddy needs to answer the Let's Encrypt
   challenge itself, so a Cloudflare record must be "DNS only").
2. On the VM, set `GH_DOMAIN=gh.<domain>` in `deploy/.env`, then
   `docker compose up -d caddy`. Caddy gets a new certificate on the first
   request (ports 80 and 443 are already open).
3. Run `../check-endpoint.sh https://gh.<domain> "$GRAPHHOPPER_TOKEN"`.
4. Update the Worker secret: `wrangler secret put GRAPHHOPPER_URL` with
   `https://gh.<domain>` (the token does not change). `wrangler secret put`
   deploys a new Worker version, so it applies at once. Send one real `/loops`.
5. Re-run the DPIA's section 9 (no change to what is sent is expected), then
   delete nothing on sslip.io (there is nothing to delete).

**Guardrails against a bill (tenancy `ProperApps`).** Detail and trial-end
steps are in `docs/audits/spend.md`.

- A quota policy `always-free-only` caps the whole tenancy at 4 A1 OCPU, 24 GB
  of A1 memory and 200 GB of block storage, and **zero of every other compute
  shape**. Oracle refuses anything else.
- A budget `offlead-any-spend` of 1 a month emails the account owner at the
  first penny of actual or forecast spend.
- The account is in Oracle's 30-day trial. At its end it becomes Always Free by
  itself. **Never press "Upgrade to Pay As You Go".**

**Idle reclaim, and the memory pre-touch.** Oracle may reclaim an Always Free
instance that stays idle: its CPU, network and memory use under 20% for 7
days. This server idles between walks, so the JVM keeps a pre-touched heap
of about 6 GB resident (the JVM's `AlwaysPreTouch` option touches the heap's
pages at start; the heap size and options are set on the VM in `deploy/.env`
through `GH_XMX`, `GH_MEM_LIMIT` and the JVM options). That is more than 20% of
the VM's 24 GB, so the instance does not count as idle. Keep resident memory
above 20% of the VM's memory if the VM is ever resized, and check it with
`free -m` or `docker stats` after a restart. If it is reclaimed anyway, the Worker falls
back to openrouteservice and the service is rebuilt from this folder on a new
VM (`runbook.md`, "GraphHopper on Oracle").

### A. Oracle Always Free ARM (the steps for a new VM)

1. **Create** (the owner's account): an Always Free
   `VM.Standard.A1.Flex` instance, Ubuntu 22.04 aarch64 (done: 4 OCPU, 24 GB,
   100 GB boot volume, a public IP, in UK London). If the region says "out of capacity", retry
   later or another availability domain.
2. **Reclaim risk:** Oracle may reclaim an Always Free instance whose CPU, network
   and memory stay under their idle thresholds for a week; this server idles
   between walks. **Do not upgrade the account to pay-as-you-go to avoid it**
   (decision 69): the heap pre-touch above keeps memory above the threshold
   instead. Keep `current` and the image reproducible: the whole service can be
   rebuilt on any host with `build-graph`.
3. **Network:** in the VCN's security list allow ingress TCP 80 and 443 from
   anywhere and 22 from your address. Oracle's Ubuntu image also has its own
   firewall rules: `sudo iptables -I INPUT 5 -p tcp --dport 80 -j ACCEPT`,
   the same for 443, then `sudo netfilter-persistent save`.
4. **Install Docker** (`curl -fsSL https://get.docker.com | sh`, or the distro
   packages) and add yourself to the `docker` group.
5. **Run:**

   ```sh
   git clone <the repo> /opt/offlead && cd /opt/offlead/services/graphhopper/deploy
   cp deploy.env.example .env      # set GH_DOMAIN (<ip-with-dashes>.sslip.io), GRAPHHOPPER_TOKEN (openssl rand -hex 32); the memory values suit 24 GB
   docker compose build            # builds natively for arm64
   ./update.sh                     # the first UK graph (the longest step), with the build's memory limit
   docker compose up -d
   ../check-endpoint.sh https://$GH_DOMAIN "$GRAPHHOPPER_TOKEN"
   ```

   Then give the Worker `GRAPHHOPPER_URL=https://<domain>` and
   `GRAPHHOPPER_TOKEN` (secrets), and send one real `/loops`.

6. **Update:** the data weekly with the cron line above (`deploy/update.sh`); the
   code (jar, config, models) with `git pull && docker compose build && docker
compose up -d`. Check the privacy logging again after a jar upgrade (below).
7. **Keep it private:** the token, `GH_*` ports unpublished (the compose file
   publishes none), 22 limited to your address, `unattended-upgrades` on, and
   `check-endpoint.sh` in the monitor.

### B. Small paid VPS

1. **Create** (the founder's account): any Linux VPS with 4 GB RAM or more
   (8 GB recommended), Ubuntu 22.04 or 24.04, x86 or ARM; the same image builds
   on either. Note the monthly price; delete the server to stop paying.
2. **Network:** a provider firewall or `ufw` that allows 22 (your address), 80
   and 443 only: `sudo ufw default deny incoming && sudo ufw allow 80,443/tcp &&
sudo ufw allow from <your address> to any port 22 && sudo ufw enable`.
3. **Swap (4 GB servers only):** the import needs more than the server serves,
   so `sudo fallocate -l 6G /swapfile && sudo chmod 600 /swapfile && sudo
mkswap /swapfile && sudo swapon /swapfile`, and stop the server during the
   build (`docker compose stop graphhopper` before `build-graph`).
4. **Install Docker and run:** as in A.4 and A.5.
5. **Update and keep private:** as in A.6 and A.7. With a provider that has
   snapshots, take one after the first good build.

### Which to choose

**Oracle was chosen (2026-10-29, decision 69).** It is free and large, but the
idle-reclaim and capacity risks fall on a service that should always be up; the
ORS fallback covers an outage but loses the loop quality. The heap pre-touch
and the "never upgrade" rule answer the reclaim risk. A VPS costs about 10 a
month and has none of those risks, and remains the move if Oracle ever
reclaims the instance for good. Moving between them is cheap: the image and
the build are the same, and only `GRAPHHOPPER_URL` changes in the Worker.

## Privacy: what is logged

The Worker never logs coordinates, and this server must not either. Two
GraphHopper loggers would, so `config.yml` sets both to WARN:

- `com.graphhopper.resources` logs one INFO line per `/route` request (client
  address, user agent, profile, distance);
- `com.graphhopper.http` (`MultiExceptionMapper`) logs rejected requests at
  INFO **with their coordinates and a stack trace**, e.g. "Point 0 is out of
  bounds: 55.9533,-3.1883".

There is no access log (`request_log.appenders: []`), and the Caddyfile has none.
Checked on a real server with a rejected and a normal request: the INFO config
logged both, the WARN config logged neither and no coordinates
(`docs/evidence/GH-WIRE/curl.txt`). Keep it that way when upgrading the jar:
re-check with that test, because logger names and levels change between
releases.

## Development: by hand against `pipeline/out`

This is how the device rig (`scripts/device-rig.sh`) runs it on the Mac, with a
graph built from a git-ignored extract. For a deployment use the sections above.

You need Java 21, `osmium-tool` (`brew install osmium-tool`) and the 11.1 jar.
The commands run from the repo root; `pipeline/spikes/router-setup.sh` checks
the jar's pinned SHA-256 and the extract's published MD5.

```sh
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home   # macOS; any Java 21 elsewhere
export TOOLS=$PWD/pipeline/out/tools
zsh pipeline/spikes/router-setup.sh tools
zsh pipeline/spikes/router-setup.sh extract europe/united-kingdom/england/greater-london
export REGION=greater-london
PBF=$TOOLS/osm/$REGION-latest.osm.pbf
for kind in green roads water residential; do zsh pipeline/spikes/router-setup.sh $kind $REGION $PBF; done
cd services/graphhopper
$JAVA_HOME/bin/java -Xmx4g -Xms1g \
  -Ddw.graphhopper.datareader.file=$PBF \
  -Ddw.graphhopper.graph.location=$TOOLS/gh/graph-$REGION \
  -Ddw.graphhopper.custom_areas.directory=$TOOLS/gh/areas-$REGION \
  -jar $TOOLS/gh/graphhopper-web-11.1.jar import config.yml
```

Run it the same way with `server config.yml` instead of `import config.yml`
(port 8989, admin 8990; override with
`-Ddw.server.application_connectors[0].port=...` and
`-Ddw.server.admin_connectors[0].port=...`). `curl -s localhost:8989/health`
answers `OK`; `/info` gives the version, the profiles and the bounding box.

Measured on the London extract (129 MB, 943,205 nodes, 1,187,400 edges) on an
M-series Mac: the areas take about 20 s in all since 2026-10-29 (3.5 minutes before, water
170 s of it), the import 167 s with a 4 GB heap, and the graph is 71 MB on disk. A
request takes 0.4 to 1.2 s on London (one round trip, flexible mode), and the
Worker sends 8 per `/loops` (12 for targets up to 45 minutes, all returned to
the client: docs/evidence/C6-C7).

## Checking the service

`pipeline/spikes/gh-wire-check.ts` posts `/loops` to a running Worker that
points at the server and checks the answer (at least 3 candidates, real path
and road ranges, lengths within +-15% of the target). Its London transcript is
`docs/evidence/GH-WIRE/transcript.txt`.
