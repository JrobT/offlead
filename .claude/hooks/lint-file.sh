#!/usr/bin/env bash
set -uo pipefail

root="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel)}"
file=$(jq -r '.tool_input.file_path // .tool_response.filePath // empty')

[ -n "$file" ] || exit 0
[ -f "$file" ] || exit 0
case "$file" in
  "$root"/*) ;;
  *) exit 0 ;;
esac
case "$file" in
  */node_modules/* | "$root"/.claude/worktrees/* | "$root"/.git/*) exit 0 ;;
esac

cd "$root" || exit 0

if ! out=$(pnpm exec prettier --write --ignore-unknown --log-level warn "$file" 2>&1); then
  printf 'prettier failed on %s\n%s\n' "$file" "$out" >&2
  exit 2
fi

case "$file" in
  *.ts | *.tsx | *.js | *.jsx | *.mjs | *.cjs)
    if ! out=$(pnpm exec eslint --fix --max-warnings=0 --no-warn-ignored "$file" 2>&1); then
      printf 'eslint failed on %s\n%s\n' "$file" "$out" >&2
      exit 2
    fi
    ;;
esac

exit 0
