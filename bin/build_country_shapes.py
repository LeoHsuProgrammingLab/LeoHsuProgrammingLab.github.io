#!/usr/bin/env python3
"""
Build assets/json/visited-countries.geojson from _data/travel.yml.

Two kinds of outline go into the file:

- A country with a `shape:` under `abroad` gets its whole outline from the
  Natural Earth 1:50m topology (world-atlas). Only those countries are kept,
  because shipping all 240 outlines would waste bytes.
- A country with `counties:` (only Taiwan has a source) gets one outline per
  listed county, from taiwan-atlas. taiwan-atlas is built from the Ministry of
  the Interior's open county boundaries. Each county feature also carries:
    country  the `country:` it belongs to in travel.yml
    label    [lng, lat] for its name: the point inside it farthest from its edge
             (the "pole of inaccessibility"). New Taipei City surrounds Taipei
             City, so its plain centre would sit inside Taipei.
    area     in square kilometres, so the map can find the country's middle.

Run it after adding or removing a `shape:` or a county:

    python3 bin/build_country_shapes.py

Names must match the source: a `shape` the Natural Earth country name, and a
county the English name in taiwan-atlas, for example "Changhua County". If one
does not match, this script lists close matches and writes nothing, rather than
writing a file with a place missing.
"""

import difflib
import heapq
import json
import math
import os
import sys
import urllib.request

WORLD_URL = "https://cdn.jsdelivr.net/npm/world-atlas@2/countries-50m.json"
# Pinned to one version, so the outlines change only when this line does.
COUNTY_SOURCES = {
    "Taiwan": "https://cdn.jsdelivr.net/npm/taiwan-atlas@2021.9.20/counties-10t.json",
}
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "_data", "travel.yml")
OUT = os.path.join(ROOT, "assets", "json", "visited-countries.geojson")
PRECISION = 4  # about 11 m, far finer than anything drawn at these zoom levels
LABEL_PRECISION_KM = 0.3
# County borders drop points that are less than this far (in degrees, about
# 55 m) from a straight line. That is under 1 pixel until zoom 12, and it cuts
# the file by about 40%. Each border line is shared by the two counties beside
# it, so both sides change the same way and no gaps open between them.
COUNTY_SIMPLIFY_DEG = 0.0005


def value(line):
    """`key: value  # comment` -> value."""
    text = line.split(":", 1)[1].split(" #", 1)[0]
    return text.strip().strip("\"'")


def read_abroad():
    """Read `shape:` and `counties:` from the `abroad` block, without PyYAML.

    Returns (shapes, counties): a list of Natural Earth names, and a dict of
    country -> list of county names.
    """
    shapes, counties = [], {}
    in_block = False
    country = None
    counties_indent = None
    with open(DATA, encoding="utf-8") as fh:
        for raw in fh:
            line = raw.rstrip("\n")
            if line.startswith("abroad:"):
                in_block = True
                continue
            if not in_block:
                continue
            if line and not line[0].isspace() and not line.startswith("-"):
                break
            stripped = line.strip()
            if not stripped or stripped.startswith("#"):
                continue
            indent = len(line) - len(line.lstrip())
            if counties_indent is not None and indent <= counties_indent:
                counties_indent = None
            if stripped.startswith("- country:"):
                country = value(stripped)
            elif stripped.startswith("shape:"):
                shapes.append((country, value(stripped)))
            elif stripped == "counties:":
                counties_indent = indent
                counties.setdefault(country, [])
            elif counties_indent is not None and stripped.startswith("- name:"):
                counties[country].append(value(stripped))
    return shapes, counties


def fetch(url):
    print("Fetching", url)
    with urllib.request.urlopen(url, timeout=120) as resp:
        return json.load(resp)


def decode_arcs(topo):
    scale = topo["transform"]["scale"]
    translate = topo["transform"]["translate"]
    out = []
    for arc in topo["arcs"]:
        x = y = 0
        pts = []
        for dx, dy in arc:
            x += dx
            y += dy
            pts.append([
                round(x * scale[0] + translate[0], PRECISION),
                round(y * scale[1] + translate[1], PRECISION),
            ])
        out.append(pts)
    return out


def simplify(pts, tol):
    """Douglas-Peucker: keep the ends, and every point that bends the line by more than tol."""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    tol2 = tol * tol
    while stack:
        i, j = stack.pop()
        (ax, ay), (bx, by) = pts[i], pts[j]
        far, at = -1.0, None
        for k in range(i + 1, j):
            d = seg_dist2(pts[k][0], pts[k][1], ax, ay, bx, by)
            if d > far:
                far, at = d, k
        if at is not None and far > tol2:
            keep[at] = True
            stack += [(i, at), (at, j)]
    return [p for p, k in zip(pts, keep) if k]


def ring(arcs, idxs):
    pts = []
    for i in idxs:
        a = arcs[~i][::-1] if i < 0 else arcs[i]
        pts.extend(a[1:] if pts else a)
    return pts


def polygons(g, arcs):
    """A topology geometry as a list of polygons, each a list of rings."""
    if g["type"] == "Polygon":
        return [[ring(arcs, r) for r in g["arcs"]]]
    if g["type"] == "MultiPolygon":
        return [[ring(arcs, r) for r in poly] for poly in g["arcs"]]
    return None


def as_geometry(polys):
    if len(polys) == 1:
        return {"type": "Polygon", "coordinates": polys[0]}
    return {"type": "MultiPolygon", "coordinates": polys}


def unknown(names, known, what):
    """Print the names that are not in `known`, with close matches. True if any."""
    missing = [n for n in names if n not in known]
    if missing:
        print(f"\nThese names are not in the {what}:")
        for m in missing:
            near = difflib.get_close_matches(m, known, n=5, cutoff=0.6)
            near += [k for k in known if k not in near and (m.lower() in k.lower() or k.lower() in m.lower())]
            print(f"  {m!r}" + (f"  did you mean: {', '.join(near[:5])}" if near else ""))
    return bool(missing)


# ----------------------------------------------------------- label and area
# Both work in kilometres on a flat projection centred on the place, which is
# accurate enough for something the size of a county.

def projector(polys):
    lat0 = math.radians(sum(p[1] for p in polys[0][0]) / len(polys[0][0]))
    kx, ky = 111.32 * math.cos(lat0), 110.574

    def to_km(r):
        return [(x * kx, y * ky) for x, y in r]

    def to_deg(x, y):
        return x / kx, y / ky

    return to_km, to_deg


def ring_area(r):
    s = 0.0
    for i in range(len(r)):
        x1, y1 = r[i - 1]
        x2, y2 = r[i]
        s += x1 * y2 - x2 * y1
    return abs(s) / 2


def seg_dist2(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    if dx or dy:
        t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)
        if t > 1:
            ax, ay = bx, by
        elif t > 0:
            ax, ay = ax + dx * t, ay + dy * t
    dx, dy = px - ax, py - ay
    return dx * dx + dy * dy


def signed_dist(x, y, rings):
    """Distance from (x, y) to the polygon's edge: positive inside, negative outside."""
    inside = False
    best = math.inf
    for r in rings:
        j = len(r) - 1
        for i in range(len(r)):
            ax, ay = r[i]
            bx, by = r[j]
            if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
                inside = not inside
            best = min(best, seg_dist2(x, y, ax, ay, bx, by))
            j = i
    return (1 if inside else -1) * math.sqrt(best)


def polylabel(rings, precision):
    """The point inside the polygon farthest from its edge (Mapbox's polylabel)."""
    xs = [p[0] for p in rings[0]]
    ys = [p[1] for p in rings[0]]
    minx, maxx, miny, maxy = min(xs), max(xs), min(ys), max(ys)
    size = min(maxx - minx, maxy - miny)
    if size == 0:
        return minx, miny

    heap = []

    def push(x, y, h):
        d = signed_dist(x, y, rings)
        heapq.heappush(heap, (-(d + h * math.sqrt(2)), x, y, h, d))

    h = size / 2
    x = minx
    while x < maxx:
        y = miny
        while y < maxy:
            push(x + h, y + h, h)
            y += size
        x += size

    cx, cy = (minx + maxx) / 2, (miny + maxy) / 2
    best = (signed_dist(cx, cy, rings), cx, cy)
    while heap:
        neg_max, x, y, h, d = heapq.heappop(heap)
        if d > best[0]:
            best = (d, x, y)
        if -neg_max - best[0] <= precision:
            continue
        h /= 2
        for sx, sy in ((-1, -1), (1, -1), (-1, 1), (1, 1)):
            push(x + sx * h, y + sy * h, h)
    return best[1], best[2]


# ---------------------------------------------------------------- builders

def country_features(shapes):
    if not shapes:
        return []
    topo = fetch(WORLD_URL)
    arcs = decode_arcs(topo)
    by_name = {g["properties"]["name"]: g for g in topo["objects"]["countries"]["geometries"]}
    if unknown([s for _, s in shapes], list(by_name), "Natural Earth country list"):
        return None

    feats = []
    for _, name in shapes:
        polys = polygons(by_name[name], arcs)
        if polys is None:
            print(f"  skipping {name}: unexpected geometry {by_name[name]['type']}")
            continue
        feats.append({
            "type": "Feature",
            "id": name,
            "properties": {"name": name},
            "geometry": as_geometry(polys),
        })
    return feats


def county_features(country, names):
    url = COUNTY_SOURCES.get(country)
    if not url:
        print(f"\n{country} has `counties:`, but county outlines exist only for: "
              f"{', '.join(COUNTY_SOURCES)}. Use `shape:` for {country}.")
        return None
    topo = fetch(url)
    arcs = [simplify(a, COUNTY_SIMPLIFY_DEG) for a in decode_arcs(topo)]
    by_name = {g["properties"]["COUNTYENG"]: g for g in topo["objects"]["counties"]["geometries"]}
    if unknown(names, list(by_name), f"{country} county list"):
        return None

    feats = []
    for name in names:
        # Simplifying can shrink a tiny islet to a line (fewer than 4 points
        # in its ring); drop those.
        polys = [[poly[0]] + [h for h in poly[1:] if len(h) >= 4]
                 for poly in polygons(by_name[name], arcs) if len(poly[0]) >= 4]
        to_km, to_deg = projector(polys)
        km = [[to_km(r) for r in poly] for poly in polys]
        sizes = [ring_area(p[0]) - sum(ring_area(hole) for hole in p[1:]) for p in km]
        # Largest island first: the name goes on it.
        order = sorted(range(len(polys)), key=lambda i: -sizes[i])
        polys = [polys[i] for i in order]
        lx, ly = to_deg(*polylabel(km[order[0]], LABEL_PRECISION_KM))
        feats.append({
            "type": "Feature",
            "id": f"{country}/{name}",
            "properties": {
                "name": name,
                "country": country,
                "label": [round(lx, PRECISION), round(ly, PRECISION)],
                "area": round(sum(sizes)),
            },
            "geometry": as_geometry(polys),
        })
    return feats


def main():
    shapes, counties = read_abroad()
    both = sorted({c for c, _ in shapes} & set(counties))
    if both:
        print(f"{', '.join(both)} has both `shape:` and `counties:` in _data/travel.yml; keep only one.")
        return 1
    if not shapes and not counties:
        print("No `shape:` or `counties:` under `abroad` in _data/travel.yml; nothing to build.")
        return 0

    feats = country_features(shapes)
    if feats is None:
        return 1
    for country, names in counties.items():
        more = county_features(country, names)
        if more is None:
            return 1
        feats += more

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump({"type": "FeatureCollection", "features": feats}, fh, separators=(",", ":"))

    size = os.path.getsize(OUT)
    print(f"\nWrote {os.path.relpath(OUT, ROOT)}  ({size / 1024:.1f} KB)")
    for f in feats:
        g = f["geometry"]
        polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
        print(f"  {f['id']:<28} {sum(len(r) for p in polys for r in p):>6} points")
    return 0


if __name__ == "__main__":
    sys.exit(main())
