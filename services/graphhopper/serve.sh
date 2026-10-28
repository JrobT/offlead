#!/usr/bin/env bash
# Runs GraphHopper on the current graph ($DATA_DIR/current, set by build-graph.sh).
#
#   GH_XMX=3g          heap (the UK graph is held in RAM: plan 3g on a 4 GB machine)
#   GH_BIND=127.0.0.1  address to listen on (the container sets 0.0.0.0 for the proxy)
#   GH_PORT=8989  GH_ADMIN_PORT=8990
#   GH_JAVA_OPTS       replaces the default JVM options entirely
set -euo pipefail
# shellcheck source=common.sh
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_java
ensure_jar

CUR=$DATA_DIR/current
[[ -f $CUR/graph/properties ]] || die "no graph at $CUR: run build-graph.sh first"

# Run from here so config.yml's relative models/ resolves. The graph and its
# areas come from the current release, so a new release is picked up on restart.
cd "$HERE"
read -r -a JVM <<<"${GH_JAVA_OPTS:--Xmx${GH_XMX:-3g} -Xms512m -XX:+ExitOnOutOfMemoryError}"
exec "$JAVA" "${JVM[@]}" \
  -Ddw.graphhopper.graph.location="$CUR/graph" \
  -Ddw.graphhopper.custom_areas.directory="$CUR/areas" \
  "-Ddw.server.application_connectors[0].bind_host=${GH_BIND:-127.0.0.1}" \
  "-Ddw.server.application_connectors[0].port=${GH_PORT:-8989}" \
  "-Ddw.server.admin_connectors[0].port=${GH_ADMIN_PORT:-8990}" \
  -jar "$GH_JAR" server config.yml
