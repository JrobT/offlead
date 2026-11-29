#!/usr/bin/env bash
set -uo pipefail

root="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel)}"
cat >/dev/null
cd "$root" || exit 0

changed=$({ git diff --name-only HEAD; git ls-files --others --exclude-standard; } | sort -u)
[ -n "$changed" ] || exit 0

failed=0
report=""
for pkg in apps/web apps/worker packages/core pipeline; do
  files=()
  while IFS= read -r f; do
    case "$f" in
      "$pkg"/*.ts | "$pkg"/*.tsx | "$pkg"/*.js | "$pkg"/*.mjs)
        [ -f "$f" ] && files+=("${f#"$pkg"/}")
        ;;
    esac
  done <<<"$changed"
  [ "${#files[@]}" -gt 0 ] || continue
  if ! out=$(cd "$pkg" && pnpm exec vitest related --run --passWithNoTests "${files[@]}" 2>&1); then
    failed=1
    report+=$(printf '\n== %s: tests related to %s\n%s\n' "$pkg" "${files[*]}" "$(printf '%s' "$out" | tail -n 80)")
  fi
done

if [ "$failed" -ne 0 ]; then
  printf 'Tests related to the changed files failed. Fix them before marking the task complete.\n%s\n' "$report" >&2
  exit 2
fi
exit 0
