#!/bin/zsh
# Router spike setup: downloads and verifies GraphHopper, BRouter, BRouter
# segments and Geofabrik extracts, builds GraphHopper's custom areas, and
# runs a timed import. Everything lands in pipeline/out/tools (git-ignored).
#
#   export JAVA_HOME=<a Java 21 JDK; see docs/evidence/lessons.md>
#   zsh pipeline/spikes/router-setup.sh tools
#   zsh pipeline/spikes/router-setup.sh segment W5_N50
#   zsh pipeline/spikes/router-setup.sh extract europe/united-kingdom/england/greater-london
#   zsh pipeline/spikes/router-setup.sh import greater-london
#
# A region is a Geofabrik extract name; `import <region>` builds its green
# and busy areas first if they're missing. Keep private regions in the
# git-ignored pipeline/out/router-local.json, not in commands or docs.
#
# Supply chain: GraphHopper 11.1 (2026-09-29) and BRouter 1.7.10 (2026-07-17)
# are both > 3 days old; their SHA-256 digests are the GitHub release asset
# digests. Geofabrik extracts must match their published .md5. brouter.de
# publishes no checksums and rebuilds segments weekly, so the segment's
# SHA-256 is pinned below as the file this spike used; a new download fails
# until the pin is updated on purpose.
set -euo pipefail

SPIKES=${0:A:h}
TOOLS=${SPIKES:h}/out/tools
JAVA=${JAVA_HOME:?set JAVA_HOME to a Java 21 JDK}/bin/java
GH_JAR=$TOOLS/gh/graphhopper-web-11.1.jar
GH_SHA=8462f758d9ea49edaded557cec5c687a0a24f004ec371cd4daaeb0534824ea33
BR_ZIP=$TOOLS/brouter/brouter-1.7.10.zip
BR_SHA=023fec3ba997758e8cd7ab9e1bae52e962af3f00b57683e3de86b84ffad01532
typeset -A SEGMENT_SHA
SEGMENT_SHA[W5_N50]=a01e60b7587ad0e15f9ea09a257de5e4044225690f9264b33bc170a9dee7f854

sha_check() {
  echo "$2  $1" | shasum -a 256 -c - || { echo "sha256 mismatch: $1"; exit 1; }
}

tools() {
  mkdir -p $TOOLS/gh $TOOLS/brouter/dist
  [[ -f $GH_JAR ]] || curl -sSLf -o $GH_JAR \
    https://github.com/graphhopper/graphhopper/releases/download/11.1/graphhopper-web-11.1.jar
  sha_check $GH_JAR $GH_SHA
  [[ -f $BR_ZIP ]] || curl -sSLf -o $BR_ZIP \
    https://github.com/abrensch/brouter/releases/download/v1.7.10/brouter-1.7.10.zip
  sha_check $BR_ZIP $BR_SHA
  unzip -q -o $BR_ZIP -d $TOOLS/brouter/dist
}

# A 5°x5° BRouter segment, e.g. W5_N50 (lon -5..0, lat 50..55).
segment() {
  local tile=$1 file=$TOOLS/brouter/$1.rd5
  mkdir -p $TOOLS/brouter
  [[ -f $file ]] || curl -sSLf -o $file https://brouter.de/brouter/segments4/$tile.rd5
  [[ -n ${SEGMENT_SHA[$tile]:-} ]] || { echo "no pinned sha256 for $tile"; exit 1; }
  sha_check $file ${SEGMENT_SHA[$tile]}
}

# A Geofabrik extract by its path, e.g. europe/united-kingdom/england/greater-london.
extract() {
  local gpath=$1 region=${1:t}
  local pbf=$TOOLS/osm/$region-latest.osm.pbf
  mkdir -p $TOOLS/osm
  # Fetch the .md5 with the extract (Geofabrik replaces both daily).
  [[ -f $pbf.md5 ]] || curl -sSf -m 60 --retry 3 -o $pbf.md5 \
    https://download.geofabrik.de/$gpath-latest.osm.pbf.md5
  [[ -f $pbf ]] || curl -sSLf -o $pbf https://download.geofabrik.de/$gpath-latest.osm.pbf
  [[ $(md5 -q $pbf) == $(cut -d' ' -f1 $pbf.md5) ]] || { echo "md5 mismatch: $pbf"; exit 1; }
  echo "$region md5 OK"
}

# Green areas (core's GREEN_ALLOWLIST plus commons and dog parks), unioned
# into one GraphHopper custom area by graphhopper/areas.java.
green() {
  local region=$1 pbf=$2
  mkdir -p $TOOLS/work $TOOLS/gh/areas-$region
  osmium tags-filter -O -o $TOOLS/work/green-$region.osm.pbf $pbf \
    a/leisure=park,common,nature_reserve,recreation_ground,dog_park \
    a/landuse=grass,meadow,recreation_ground,village_green,forest \
    a/natural=grassland,scrub,heath,wood
  osmium export -O -o $TOOLS/work/green-$region.geojsonseq -f geojsonseq \
    -x print_record_separator=false --geometry-types=polygon \
    $TOOLS/work/green-$region.osm.pbf
  $JAVA -cp $GH_JAR $SPIKES/graphhopper/areas.java green \
    $TOOLS/work/green-$region.geojsonseq $TOOLS/gh/areas-$region/green.geojson
}

# Car-road centrelines (residential and up, no service roads) for the
# router-agnostic roadside share, and GraphHopper's "busy" area: a 15 m band
# around trunk to tertiary roads.
roads() {
  local region=$1 pbf=$2
  mkdir -p $TOOLS/work $TOOLS/gh/areas-$region
  osmium tags-filter -O -o $TOOLS/work/roads-$region.osm.pbf $pbf \
    w/highway=motorway,motorway_link,trunk,trunk_link,primary,primary_link,secondary,secondary_link,tertiary,tertiary_link,unclassified,residential,living_street
  osmium export -O -o $TOOLS/work/roads-$region.geojsonseq -f geojsonseq \
    -x print_record_separator=false --geometry-types=linestring \
    $TOOLS/work/roads-$region.osm.pbf
  $JAVA -cp $GH_JAR $SPIKES/graphhopper/areas.java busy \
    $TOOLS/work/roads-$region.geojsonseq $TOOLS/gh/areas-$region/busy.geojson
}

# Waterways and lake edges (the "by the water" band) and residential
# landuse, for the tuned custom model (graphhopper/foot-green-tuned.json).
water() {
  local region=$1 pbf=$2
  mkdir -p $TOOLS/work $TOOLS/gh/areas-$region
  osmium tags-filter -O -o $TOOLS/work/water-$region.osm.pbf $pbf \
    w/waterway=river,stream,canal,brook a/natural=water a/landuse=reservoir,basin
  osmium export -O -o $TOOLS/work/water-$region.geojsonseq -f geojsonseq \
    -x print_record_separator=false $TOOLS/work/water-$region.osm.pbf
  $JAVA -cp $GH_JAR $SPIKES/graphhopper/areas.java water \
    $TOOLS/work/water-$region.geojsonseq $TOOLS/gh/areas-$region/water.geojson
}

residential() {
  local region=$1 pbf=$2
  mkdir -p $TOOLS/work $TOOLS/gh/areas-$region
  osmium tags-filter -O -o $TOOLS/work/residential-$region.osm.pbf $pbf a/landuse=residential
  osmium export -O -o $TOOLS/work/residential-$region.geojsonseq -f geojsonseq \
    -x print_record_separator=false --geometry-types=polygon \
    $TOOLS/work/residential-$region.osm.pbf
  $JAVA -cp $GH_JAR $SPIKES/graphhopper/areas.java residential \
    $TOOLS/work/residential-$region.geojsonseq $TOOLS/gh/areas-$region/residential.geojson
}

# Timed GraphHopper import; /usr/bin/time -l reports peak RSS.
import_region() {
  local region=$1 pbf=${2:-$TOOLS/osm/$1-latest.osm.pbf} heap=${3:-4g}
  local graph=$TOOLS/gh/graph-$region
  [[ -f $TOOLS/gh/areas-$region/green.geojson ]] || green $region $pbf
  [[ -f $TOOLS/gh/areas-$region/busy.geojson ]] || roads $region $pbf
  [[ -f $TOOLS/gh/areas-$region/water.geojson ]] || water $region $pbf
  [[ -f $TOOLS/gh/areas-$region/residential.geojson ]] || residential $region $pbf
  rm -rf $graph
  /usr/bin/time -l $JAVA -Xmx$heap -Xms1g \
    -Ddw.graphhopper.datareader.file=$pbf \
    -Ddw.graphhopper.graph.location=$graph \
    -Ddw.graphhopper.custom_models.directory=$SPIKES/graphhopper \
    -Ddw.graphhopper.custom_areas.directory=$TOOLS/gh/areas-$region \
    -jar $GH_JAR import $SPIKES/graphhopper/config.yml \
    > $TOOLS/gh/import-$region.log 2> $TOOLS/gh/import-$region.time
  tail -n 20 $TOOLS/gh/import-$region.time
  du -sh $graph $pbf
}

case ${1:-} in
  tools) tools ;;
  segment) segment $2 ;;
  extract) extract $2 ;;
  green) green $2 ${3:-$TOOLS/osm/$2-latest.osm.pbf} ;;
  roads) roads $2 ${3:-$TOOLS/osm/$2-latest.osm.pbf} ;;
  water) water $2 ${3:-$TOOLS/osm/$2-latest.osm.pbf} ;;
  residential) residential $2 ${3:-$TOOLS/osm/$2-latest.osm.pbf} ;;
  import) import_region $2 ${3:-} ${4:-} ;;
  *)
    echo "usage: $0 tools | segment <tile> | extract <geofabrik path> |" \
      "green|roads|water|residential <region> [pbf] | import <region> [pbf] [heap]" >&2
    exit 2
    ;;
esac
