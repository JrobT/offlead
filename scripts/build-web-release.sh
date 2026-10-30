#!/usr/bin/env bash
# Builds the web app for Cloudflare Pages (production), into apps/web/dist.
#
#   scripts/build-web-release.sh
#
# Used by .github/workflows/deploy.yml and by hand (docs/runbook.md, "Deploy").
# Needs `pnpm install` first. Deploys nothing and needs no secrets: the Worker
# URL below is public.
#
# Steps, in order. Add a new step as its own numbered block, before the web
# build if the build needs its output.
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
DIST=$ROOT/apps/web/dist

# The production Worker. The build puts its origin in the CSP connect-src.
export VITE_API_BASE=https://offlead-worker-production.offlead-worker.workers.dev
# Dog pins and green areas, served by the same Worker (GET /data). Without it
# the app shows no dog spots, whatever DATA_SERVING says (docs/runbook.md, "Deploy").
export VITE_DATA_BASE=$VITE_API_BASE/data
# A release build must never be a local one (src/security/buildChecks.ts).
unset OFFLEAD_LOCAL_BUILD

# 1. Postcode area files (apps/web/public/pc/, git-ignored): OS Code-Point Open
#    from the OS Downloads API (no key), plus the committed BT sectors. The app
#    looks postcodes up in them on the phone (docs/runbook.md, "Postcode data");
#    the web build refuses to run without them. About 10 s and a 15 MB download.
echo "== 1. postcode files"
pnpm --dir "$ROOT" --filter @offlead/pipeline postcodes:build

# 2. The web app: typecheck, then vite build. The build itself refuses a
#    missing or non-https VITE_API_BASE, and a _headers without its origin.
echo "== 2. web build (VITE_API_BASE=$VITE_API_BASE, VITE_DATA_BASE=$VITE_DATA_BASE)"
rm -rf "$DIST"
pnpm --dir "$ROOT" --filter @offlead/web build

# 3. Check what Pages will serve: the CSP has the Worker, and nothing local.
echo "== 3. check dist/_headers"
grep -q "^ *Content-Security-Policy:.*connect-src[^;]*$VITE_API_BASE" "$DIST/_headers" \
  || { echo "FAIL: dist/_headers has no CSP connect-src with $VITE_API_BASE"; exit 1; }
if grep -qiE 'localhost|127\.0\.0\.1' "$DIST/_headers"; then
  echo "FAIL: dist/_headers mentions a local host"
  exit 1
fi

# 4. The postcode files went into the build: one release, with SW and BT in it.
echo "== 4. check dist/pc"
ls "$DIST"/pc/*/SW.json "$DIST"/pc/*/BT.json >/dev/null \
  || { echo "FAIL: dist/pc has no SW or BT postcode file"; exit 1; }

echo "ok: $DIST is ready for 'wrangler pages deploy' ($(find "$DIST" -type f | wc -l | tr -d ' ') files)"
