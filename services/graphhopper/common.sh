# shellcheck shell=bash
# Sourced by serve.sh and build-graph.sh; not run on its own.
# Works in the container (HERE=/opt/graphhopper, DATA_DIR=/data) and on a host
# (Linux or macOS) straight from a checkout.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=jar.env
. "$HERE/jar.env"

DATA_DIR=${DATA_DIR:-$HERE/data}

say() { printf '[graphhopper] %s\n' "$*"; }
die() { printf '[graphhopper] ERROR: %s\n' "$*" >&2; exit 1; }

sha256_of() {
  if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}
md5_of() {
  if command -v md5sum >/dev/null; then md5sum "$1" | cut -d' ' -f1; else md5 -q "$1"; fi
}

# GraphHopper 11 needs Java 21 (the build also needs a JDK, for the areas tool,
# unless AREAS_CLASSES is set, as it is in the image).
require_java() {
  JAVA=${JAVA_HOME:+$JAVA_HOME/bin/}java
  command -v "$JAVA" >/dev/null || die "no Java: install Java 21 or set JAVA_HOME"
  local v
  v=$("$JAVA" -version 2>&1 | sed -n '1s/^[^"]*"\([0-9]*\).*/\1/p')
  [[ $v == 21 ]] || die "Java 21 is required, found ${v:-unknown}"
}

# The pinned jar: the image ships it; on a host it is downloaded once into
# $DATA_DIR/tools and always checked against GH_SHA256.
ensure_jar() {
  if [[ -z ${GH_JAR:-} ]]; then
    if [[ -f $HERE/graphhopper-web.jar ]]; then GH_JAR=$HERE/graphhopper-web.jar
    else GH_JAR=$DATA_DIR/tools/graphhopper-web-$GH_VERSION.jar; fi
  fi
  if [[ ! -f $GH_JAR ]]; then
    say "downloading GraphHopper $GH_VERSION"
    mkdir -p "$(dirname "$GH_JAR")"
    curl -fsSL --retry 3 -o "$GH_JAR.tmp" "$GH_JAR_URL" || { rm -f "$GH_JAR.tmp"; die "jar download failed"; }
    mv "$GH_JAR.tmp" "$GH_JAR"
  fi
  [[ $(sha256_of "$GH_JAR") == "$GH_SHA256" ]] || die "sha256 mismatch on $GH_JAR (expected the pinned $GH_VERSION release)"
}

# Waits up to $2 seconds for a /health that answers OK.
wait_health() {
  local url=$1 i
  for ((i = 0; i < ${2:-120}; i++)); do
    [[ $(curl -s -m 3 "$url" || true) == OK ]] && return 0
    sleep 1
  done
  return 1
}
