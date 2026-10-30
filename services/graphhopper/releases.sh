# shellcheck shell=bash
# The graph releases under $DATA_DIR, for build-graph.sh (sourced after common.sh;
# not run on its own). Kept apart so the pipeline tests drive the same functions
# with a fake build and a fake docker.
#
#   releases/<stamp>/            one build: graph/, areas/, import.log, and
#     built-by                   the code fingerprint of the image that built it
#     FAILED                     set when it failed its health check and no rollback
#                                could move off it (it is pruned once not current)
#   current -> releases/<stamp>  what the server runs; replaced with rename(2)
#   last-good                    "<stamp> <fingerprint>": the release a server was last
#                                healthy on, and the code fingerprint of that server
#
# The fingerprint covers what a graph and the server reading it must agree on: the
# jar, config.yml (the encoded values and profiles), the models and our import. A
# graph built by one fingerprint may not load on another (docs/evidence/GH-EV), so
# a rollback goes only to a last-good release that a server with the same
# fingerprint was healthy on.

# This code's fingerprint (GH_FINGERPRINT overrides it, for the tests).
graph_fingerprint() {
  if [[ -n ${GH_FINGERPRINT:-} ]]; then printf '%s' "$GH_FINGERPRINT"; return; fi
  local f list='' files=("$HERE/jar.env" "$HERE/config.yml")
  for f in "$HERE"/models/*.json; do files+=("$f"); done
  # The image has the import compiled; a host runs it from source.
  if [[ -d $HERE/import-classes ]]; then
    for f in "$HERE"/import-classes/*.class; do files+=("$f"); done
  else
    files+=("$HERE/ext/OffleadImport.java")
  fi
  for f in "${files[@]}"; do
    [[ -f $f ]] || die "cannot fingerprint the code: $f is missing"
    list+="${f#"$HERE"/} $(sha256_of "$f")"$'\n'
  done
  if command -v sha256sum >/dev/null; then printf '%s' "$list" | sha256sum | cut -c1-16
  else printf '%s' "$list" | shasum -a 256 | cut -c1-16; fi
}

# Atomically point $DATA_DIR/current at a release (rename(2) replaces a symlink
# without following it; `ln -sfn` and `mv` differ between GNU and BSD).
link_current() {
  rm -f "$DATA_DIR/.current.new"
  ln -s "releases/$1" "$DATA_DIR/.current.new"
  perl -e 'rename($ARGV[0], $ARGV[1]) or die "rename: $!\n"' "$DATA_DIR/.current.new" "$DATA_DIR/current"
}
current_release() { local t; t=$(readlink "$DATA_DIR/current" 2>/dev/null || true); printf '%s' "${t#releases/}"; }
has_graph() { [[ -n $1 && -f $DATA_DIR/releases/$1/graph/properties ]]; }

# Sets LG_STAMP and LG_FP from last-good (both empty when there is none).
read_last_good() {
  LG_STAMP='' LG_FP=''
  if [[ -f $DATA_DIR/last-good ]]; then read -r LG_STAMP LG_FP <"$DATA_DIR/last-good" || true; fi
}

# Moves a checked build ($DATA_DIR/releases/<stamp>.building) into place and points
# current at it. The release records the fingerprint that built it.
swap_in() {
  local stamp=$1 fp
  fp=$(graph_fingerprint)
  printf '%s\n' "$fp" >"$DATA_DIR/releases/$stamp.building/built-by"
  mv "$DATA_DIR/releases/$stamp.building" "$DATA_DIR/releases/$stamp"
  link_current "$stamp"
}

# After a healthy start: the current release, served by this code, is the last good one.
mark_good() {
  local cur fp
  cur=$(current_release)
  has_graph "$cur" || die "no current release to mark good"
  fp=$(graph_fingerprint)
  printf '%s %s\n' "$cur" "$fp" >"$DATA_DIR/.last-good.new"
  mv -f "$DATA_DIR/.last-good.new" "$DATA_DIR/last-good" # a rename: never half written
  rm -f "$DATA_DIR/releases/$cur/FAILED"
  say "last good: $cur (served by code $fp)"
}

# Points current back at the last good release and deletes the failed one.
# Returns 0 when it did, 3 when there is nothing to roll back to (no last good
# release, or it is the current one), 4 when it refuses: the last good release
# was served by other code, which this image may not be able to read. It never
# deletes the release it leaves current; that one is marked FAILED instead.
rollback_release() {
  local cur fp
  cur=$(current_release)
  fp=$(graph_fingerprint)
  read_last_good
  if ! has_graph "$LG_STAMP"; then
    [[ -z $cur || ! -d $DATA_DIR/releases/$cur ]] || touch "$DATA_DIR/releases/$cur/FAILED"
    say "NO ROLLBACK: there is no known-good release (is this the first graph?); current stays ${cur:-none}"
    return 3
  fi
  if [[ $LG_STAMP == "$cur" ]]; then
    say "NO ROLLBACK: the current release $cur is the last good one, so the graph is not what failed (look at the server's memory and logs)"
    return 3
  fi
  if [[ $LG_FP != "$fp" ]]; then
    [[ -z $cur || ! -d $DATA_DIR/releases/$cur ]] || touch "$DATA_DIR/releases/$cur/FAILED"
    say "ROLLBACK REFUSED: the last good release $LG_STAMP was served by code $LG_FP, but this image is $fp and may not read that graph; current stays ${cur:-none} (docs/runbook.md, \"GraphHopper on Oracle\")"
    return 4
  fi
  link_current "$LG_STAMP"
  say "current is now $LG_STAMP, the last good release (was ${cur:-none})"
  if [[ -n $cur && -d $DATA_DIR/releases/$cur ]]; then
    rm -rf "${DATA_DIR:?}/releases/$cur"
    say "removed the failed release $cur"
  fi
  return 0
}

# Keeps current and last-good whatever their age, then the newest other releases
# (never one marked FAILED) up to $1 releases in all. Unfinished builds are left alone.
prune_releases() {
  local keep=$1 cur n=0 d r
  cur=$(current_release)
  read_last_good
  [[ -z $cur ]] || n=$((n + 1))
  [[ -z $LG_STAMP || $LG_STAMP == "$cur" || ! -d $DATA_DIR/releases/$LG_STAMP ]] || n=$((n + 1))
  for d in "$DATA_DIR"/releases/*; do
    [[ -d $d ]] || continue
    r=${d##*/}
    [[ $r == *.building || $r == "$cur" || $r == "$LG_STAMP" ]] || printf '%s\n' "$r"
  done | sort -r | while read -r r; do
    if [[ ! -f $DATA_DIR/releases/$r/FAILED ]] && ((n < keep)); then
      n=$((n + 1))
    else
      say "removing old release $r"
      rm -rf "${DATA_DIR:?}/releases/$r"
    fi
  done
}
