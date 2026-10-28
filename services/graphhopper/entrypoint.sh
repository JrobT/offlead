#!/usr/bin/env bash
# Image entrypoint: `serve` (default), `build-graph [args]`, or any other command.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
case "${1:-serve}" in
  serve) exec ./serve.sh ;;
  build-graph) shift; exec ./build-graph.sh "$@" ;;
  *) exec "$@" ;;
esac
