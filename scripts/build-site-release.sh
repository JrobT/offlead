#!/usr/bin/env bash
# Builds the brand site (static one-page site for Offlead) into apps/web/dist-site.
#
#   scripts/build-site-release.sh
#
# Usage: scripts/build-site-release.sh
# Needs `pnpm install --offline --frozen-lockfile` first.
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
DIST=$ROOT/apps/web/dist-site

echo "== brand site build"
pnpm --dir "$ROOT" --filter @offlead/web build:site

# Check expected output files exist in dist-site.
check() {
  if [ ! -f "$DIST/$1" ]; then
    echo "FAIL: dist-site/$1 is missing"
    exit 1
  fi
}

check "index.html"
check "privacy/index.html"
check "terms/index.html"
check "_redirects"
check "_headers"
check "sw.js"
check "sitemap.xml"

# manifest.webmanifest must NOT exist (no install prompts on the brand site).
if [ -f "$DIST/manifest.webmanifest" ]; then
  echo "FAIL: dist-site/manifest.webmanifest must not exist"
  exit 1
fi

echo "ok: $DIST is ready for static hosting"
