#!/bin/zsh
# Starts or stops the router spike's local servers (slot 3: ports 8990-8999).
#
#   export JAVA_HOME=<a Java 21 JDK; see docs/evidence/lessons.md>
#   zsh pipeline/spikes/router-servers.sh start | stop | status
#
# Regions and ports come from the git-ignored pipeline/out/router-local.json:
#   { "graphhopper": [{ "region": "greater-london", "port": 8992, "admin": 8993 }],
#     "brouter": { "port": 8994, "segments": ["W5_N50"] } }
# Without it: Greater London GraphHopper on 8992/8993 and BRouter on 8994.
#
# Stops by port, never by process name, so other agents' servers survive.
set -uo pipefail

SPIKES=${0:A:h}
TOOLS=${SPIKES:h}/out/tools
LOCAL=${SPIKES:h}/out/router-local.json
JAVA=${JAVA_HOME:?set JAVA_HOME to a Java 21 JDK}/bin/java
GH_JAR=$TOOLS/gh/graphhopper-web-11.1.jar
BR=$TOOLS/brouter/dist/brouter-1.7.10

# "region port admin" per line, then "brouter <port> <segment> ...".
config() {
  python3 -I - "$LOCAL" <<'EOF'
import json, os, sys
path = sys.argv[1]
c = json.load(open(path)) if os.path.exists(path) else {}
for g in c.get('graphhopper', [{'region': 'greater-london', 'port': 8992, 'admin': 8993}]):
    print(g['region'], g['port'], g['admin'])
b = c.get('brouter', {'port': 8994, 'segments': ['W5_N50']})
print('brouter', b['port'], *b['segments'])
EOF
}

up() { lsof -ti tcp:$1 -sTCP:LISTEN >/dev/null 2>&1 }

start_gh() {
  local region=$1 port=$2 admin=$3
  up $port && { echo ":$port already up"; return 0 }
  nohup $JAVA -Xmx3g -Xms512m \
    -Ddw.graphhopper.datareader.file=$TOOLS/osm/$region-latest.osm.pbf \
    -Ddw.graphhopper.graph.location=$TOOLS/gh/graph-$region \
    -Ddw.graphhopper.custom_models.directory=$SPIKES/graphhopper \
    -Ddw.graphhopper.custom_areas.directory=$TOOLS/gh/areas-$region \
    "-Ddw.server.application_connectors[0].port=$port" \
    "-Ddw.server.admin_connectors[0].port=$admin" \
    -jar $GH_JAR server $SPIKES/graphhopper/config.yml \
    > $TOOLS/gh/server-$region.log 2>&1 &
}

start_brouter() {
  local port=$1
  shift
  up $port && { echo ":$port already up"; return 0 }
  mkdir -p $TOOLS/brouter/segments4 $TOOLS/brouter/profiles $TOOLS/brouter/custom
  for tile in "$@"; do ln -sf $TOOLS/brouter/$tile.rd5 $TOOLS/brouter/segments4/$tile.rd5; done
  cp $BR/profiles2/lookups.dat $TOOLS/brouter/profiles/
  cp $SPIKES/router-brouter-walk.brf $TOOLS/brouter/profiles/offlead-walk.brf
  nohup $JAVA -Xmx256M -Xms128M -Xmn8M -DmaxRunningTime=60 -DuseRFCMimeType=false \
    -cp $BR/brouter-1.7.10-all.jar btools.server.RouteServer \
    $TOOLS/brouter/segments4 $TOOLS/brouter/profiles $TOOLS/brouter/custom $port 4 127.0.0.1 \
    > $TOOLS/brouter/server.log 2>&1 &
}

ports() {
  config | while read -r name a b; do
    if [[ $name == brouter ]]; then echo $a; else echo $a; echo $b; fi
  done
}

case ${1:-} in
  start)
    config | while read -r name a rest; do
      if [[ $name == brouter ]]; then start_brouter $a ${=rest}; else start_gh $name $a $rest; fi
    done
    ;;
  stop)
    for port in $(ports); do
      pids=$(lsof -ti tcp:$port -sTCP:LISTEN 2>/dev/null)
      [[ -n $pids ]] && echo "stopping :$port ($pids)" && kill ${=pids}
    done
    true
    ;;
  status)
    for port in $(ports); do up $port && echo ":$port up" || echo ":$port down"; done
    ;;
  *) echo "usage: $0 start | stop | status" >&2; exit 2 ;;
esac
