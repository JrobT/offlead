#!/usr/bin/env bash
# Runs GraphHopper on the current graph ($DATA_DIR/current, set by build-graph.sh).
#
#   GH_XMX=3g          heap (the UK graph is held in RAM: 1.2 GB, at most 1.7 GB with 12 round
#                      trips at once, with 4 MB heap regions; docs/evidence/GH-EV)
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

# Run from here so config.yml's relative models/ resolves. The graph comes from
# the current release, so a new release is picked up on restart. No areas: the
# import stored them in the graph as encoded values (offlead_green ...).
cd "$HERE"
# 4 MB heap regions: up to a 4g heap G1's regions are 2 MB, and it stores each of the
# graph's 1 MB arrays in a region of its own, which doubles the graph's heap (2.4 GB
# for the UK at 3g against 1.2 GB).
read -r -a JVM <<<"${GH_JAVA_OPTS:--Xmx${GH_XMX:-3g} -Xms512m -XX:G1HeapRegionSize=4m -XX:+ExitOnOutOfMemoryError}"
exec "$JAVA" "${JVM[@]}" \
  -Ddw.graphhopper.graph.location="$CUR/graph" \
  "-Ddw.server.application_connectors[0].bind_host=${GH_BIND:-127.0.0.1}" \
  "-Ddw.server.application_connectors[0].port=${GH_PORT:-8989}" \
  "-Ddw.server.admin_connectors[0].port=${GH_ADMIN_PORT:-8990}" \
  -jar "$GH_JAR" server config.yml
