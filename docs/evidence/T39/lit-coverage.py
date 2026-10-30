"""lit=* coverage by length for walkable highways in the sample areas.

usage: python3 -I coverage.py <dir> <name>... ; writes CSV rows to stdout.
"""
import json
import math
import subprocess
import sys

PATHS = {"footway", "path", "track", "bridleway", "cycleway", "pedestrian", "steps"}
ROADS = {"residential", "living_street", "service", "unclassified", "tertiary", "secondary",
         "primary", "trunk", "road"}
for suffix in ("tertiary", "secondary", "primary", "trunk"):
    ROADS.add(suffix + "_link")
YES = {"yes", "24/7", "automatic", "limited", "interval", "sunset-sunrise", "dusk-dawn"}


def length_m(coords):
    total = 0.0
    for (x1, y1), (x2, y2) in zip(coords, coords[1:]):
        k = math.cos(math.radians((y1 + y2) / 2))
        total += math.hypot((x2 - x1) * k, y2 - y1) * 111_195
    return total


def lit_class(value):
    if value is None:
        return "untagged"
    if value in YES:
        return "yes"
    if value in {"no", "disused"}:
        return "no"
    return "other"


def main():
    directory, names = sys.argv[1], sys.argv[2:]
    print("area,group,km,lit_yes_pct,lit_no_pct,untagged_pct,other_pct,sidewalk_footways_km")
    for name in names:
        src = f"{directory}/{name}.osm.pbf"
        ways = f"{directory}/{name}-hw.osm.pbf"
        subprocess.run(["osmium", "tags-filter", "-O", "-o", ways, src, "w/highway"], check=True)
        out = subprocess.run(["osmium", "export", "-f", "geojsonseq", "-x", "print_record_separator=false",
                              "--geometry-types=linestring", ways], check=True, capture_output=True, text=True).stdout
        sums = {}
        sidewalk = 0.0
        for line in out.splitlines():
            f = json.loads(line)
            p = f["properties"]
            hw = p.get("highway")
            group = "paths" if hw in PATHS else "roads" if hw in ROADS else None
            if group is None:
                continue
            km = length_m(f["geometry"]["coordinates"]) / 1000
            if hw == "footway" and p.get("footway") == "sidewalk":
                sidewalk += km
            for g in (group, "all"):
                d = sums.setdefault(g, {})
                c = lit_class(p.get("lit"))
                d[c] = d.get(c, 0.0) + km
        for g in ("paths", "roads", "all"):
            d = sums.get(g, {})
            total = sum(d.values()) or 1
            pct = lambda k: round(100 * d.get(k, 0.0) / total, 1)
            print(f"{name},{g},{round(sum(d.values()), 1)},{pct('yes')},{pct('no')},{pct('untagged')},{pct('other')},"
                  f"{round(sidewalk, 1) if g == 'paths' else ''}")


main()
