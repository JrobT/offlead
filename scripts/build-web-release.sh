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

# 1. The web app: typecheck, then vite build. The build itself refuses a
#    missing or non-https VITE_API_BASE, and a _headers without its origin.
echo "== 1. web build (VITE_API_BASE=$VITE_API_BASE, VITE_DATA_BASE=$VITE_DATA_BASE)"
rm -rf "$DIST"
pnpm --dir "$ROOT" --filter @offlead/web build

# 2. Check what Pages will serve: the CSP has the Worker, and nothing local.
echo "== 2. check dist/_headers"
grep -q "^ *Content-Security-Policy:.*connect-src[^;]*$VITE_API_BASE" "$DIST/_headers" \
  || { echo "FAIL: dist/_headers has no CSP connect-src with $VITE_API_BASE"; exit 1; }
if grep -qiE 'localhost|127\.0\.0\.1' "$DIST/_headers"; then
  echo "FAIL: dist/_headers mentions a local host"
  exit 1
fi

echo "ok: $DIST is ready for 'wrangler pages deploy' ($(find "$DIST" -type f | wc -l | tr -d ' ') files)"
