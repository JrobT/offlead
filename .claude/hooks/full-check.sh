#!/usr/bin/env bash
set -uo pipefail

root="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel)}"
cat >/dev/null
cd "$root" || exit 0

if ! out=$(pnpm typecheck 2>&1); then
  printf 'Type check failed (pnpm typecheck). Fix it before stopping.\n%s\n' "$(printf '%s' "$out" | tail -n 80)" >&2
  exit 2
fi

if ! out=$(pnpm test 2>&1); then
  printf 'Test suite failed (pnpm test). Fix it before stopping.\n%s\n' "$(printf '%s' "$out" | tail -n 120)" >&2
  exit 2
fi
exit 0
