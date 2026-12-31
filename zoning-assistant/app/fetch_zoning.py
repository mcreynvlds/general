"""Add a city's own zoning map, addresses and lot sizes to the map tiles made by fetch_map.py. Run that first.

    pip install shapely
    python -m app.fetch_zoning barrie \\
        --zoning https://gispublic.barrie.ca/arcgis/rest/services/Open_Data/Planning/MapServer/0 \\
        --addresses https://gispublic.barrie.ca/arcgis/rest/services/Open_Data/AddressVW/MapServer/0 \\
        --parcels https://gispublic.barrie.ca/arcgis/rest/services/Open_Data/ParcelPublishing/MapServer/2 \\
        --credit "Contains information licensed under the Open Government Licence – Barrie."

The three links are layers on the city's public ArcGIS server. The column names below are Barrie's.
Zones go into each tile as {"zones": [[code, name, [special provisions], [holds], bylaw]], "z": [[index, ring, ...]]}.
addresses.json is {"zones": [the same], "streets": {street: [[number, x, y, [zone indexes], lot width, lot depth]]}},
in metres from the city's centre. It holds the zone of every address, so the page can give the zoning rules even
where the map can't be shown. A lot's width is measured along its street. Both come from the rectangle that best fits the parcel, so an
irregular lot is only roughly right.
"""
import argparse
import json
import math
import re
import urllib.parse
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date

from .store import DATA_DIR

WORDS = {"ST": "Street", "DR": "Drive", "CRES": "Crescent", "RD": "Road", "AVE": "Avenue", "CRT": "Court", "PL": "Place", "BLVD": "Boulevard", "TERR": "Terrace",
         "CIR": "Circle", "HTS": "Heights", "SQ": "Square", "PKY": "Parkway", "LN": "Lane", "N": "North", "S": "South", "E": "East", "W": "West"}


def layer(url: str) -> list[dict]:
    """Every feature of an ArcGIS layer as GeoJSON in longitude and latitude."""
    def get(**q):
        with urllib.request.urlopen(f"{url}/query?{urllib.parse.urlencode({'where': '1=1', **q})}", timeout=90) as r:
            return json.load(r)

    def page(start):
        for left in (2, 1, 0):
            try:
                return get(outFields="*", outSR=4326, f="geojson", orderByFields="OBJECTID", resultOffset=start, resultRecordCount=1000)["features"]
            except (OSError, KeyError):
                if not left:
                    raise

    total = get(returnCountOnly="true", f="json")["count"]
    with ThreadPoolExecutor(6) as pool:
        out = [x for part in pool.map(page, range(0, total, 1000)) for x in part]
    if len(out) != total:
        raise SystemExit(f"{url} says it has {total} features but sent {len(out)}. Try again.")
    return out


def lines(tile: dict, col: int, row: int, size: int):
    """The streets of a tile as (name, points in metres from the city's centre)."""
    for _, cls, n, l in tile.get("r", []):
        x, y, pts = col * size * 10, row * size * 10, []
        for dx, dy in zip(l[::2], l[1::2]):
            x, y = x + dx, y + dy
            pts.append((x / 10, y / 10))
        if len(pts) > 1:
            yield tile["names"][n], cls, pts


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("slug")
    for name in ("zoning", "addresses", "parcels", "credit"):
        p.add_argument("--" + name, required=True)
    a = p.parse_args(argv)

    from shapely import affinity, make_valid
    from shapely.geometry import LineString, box, shape
    from shapely.strtree import STRtree

    folder = DATA_DIR / a.slug / "map"
    index = json.loads((folder / "index.json").read_text(encoding="utf-8"))
    lon, lat = index["center"]
    size, ky, kx = index["tile"], 110540, 111320 * math.cos(math.radians(lat))
    tiles = {n: json.loads((folder / f"{n}.json").read_text(encoding="utf-8")) for n in index["tiles"]}
    with ThreadPoolExecutor(3) as pool:
        zoning, points, parcels = pool.map(layer, (a.zoning, a.addresses, a.parcels))

    def metres(f):
        return affinity.affine_transform(shape(f["geometry"]), [kx, 0, 0, ky, -lon * kx, -lat * ky])

    def flat(coords, col, row):
        out, px, py = [], col * size * 10, row * size * 10
        for x, y in coords:
            x, y = round(x * 10), round(y * 10)
            if not out or x != px or y != py:
                out += [x - px, y - py]
                px, py = x, y
        return out

    def polygons(g):
        return [q for q in getattr(g, "geoms", [g]) if q.geom_type == "Polygon" and q.area > 1]

    for t in tiles.values():
        t["zones"], t["z"] = [], []
    every, areas = [], []
    for f in zoning:
        v = f["properties"]
        if not f["geometry"] or not v["ZONING"]:
            continue
        special = v["SPECIAL"] or ""
        zone = [v["ZONING"].strip(), (v["DESCRIPT"] or "").strip(), [int(n) for n in re.findall(r"SP-?\s*(\d+)", special)],
                [int(n) for n in re.findall(r"H-(\d+)", v["HOLD"] or "")], v["BYLAWNO"] or ""]
        g = make_valid(metres(f)).simplify(.4)
        if zone not in every:
            every.append(zone)
        areas.append((every.index(zone), g))
        x0, y0, x1, y1 = (math.floor(c / size) for c in g.bounds)
        for col in range(x0, x1 + 1):
            for row in range(y0, y1 + 1):
                t = tiles.get(f"{col}_{row}")
                if t is None:
                    continue
                for q in polygons(make_valid(g.intersection(box(col * size, row * size, (col + 1) * size, (row + 1) * size)))):
                    if zone not in t["zones"]:
                        t["zones"].append(zone)
                    t["z"].append([t["zones"].index(zone), *(flat(r.coords[:-1], col, row) for r in (q.exterior, *q.interiors))])

    streets = [(n, LineString(pts)) for k, t in tiles.items() for n, cls, pts in lines(t, *map(int, k.split("_")), size) if cls != "service"]
    key = lambda s: re.sub(r"[^a-z0-9 ]", "", s.lower())
    spelled = {key(n): n for n, _ in streets if n}  # OpenStreetMap knows its McDonald from its Macdonald
    near = STRtree([s for _, s in streets])
    lots = {}
    for f in parcels:
        if f["geometry"]:
            g = max(polygons(make_valid(metres(f))), key=lambda q: q.area, default=None)
            old = lots.get(f["properties"]["PARCELID"])
            if g is not None and (old is None or g.area > old.area):
                lots[f["properties"]["PARCELID"]] = g

    def sides(g, street):
        """How wide the lot is along its street, and how deep."""
        found = [streets[i] for i in near.query(g.buffer(40))]
        found = [s for n, s in found if key(n) == key(street)] or [s for _, s in found]
        ring = list(g.minimum_rotated_rectangle.exterior.coords)
        edge = [(ring[i + 1][0] - ring[i][0], ring[i + 1][1] - ring[i][1]) for i in (0, 1)]
        long = [math.hypot(*e) for e in edge]
        if min(long) < 1:
            return None
        if found:
            s = min(found, key=g.distance)
            at = s.project(g.centroid)
            q0, q1 = s.interpolate(max(0, at - 5)), s.interpolate(at + 5)
            along = [abs(e[0] * (q1.x - q0.x) + e[1] * (q1.y - q0.y)) / n for e, n in zip(edge, long)]
        else:
            along = [long[1], long[0]]  # no street close by: call the short side the front
        w = long[0] if along[0] >= along[1] else long[1]
        return round(w * 2) / 2, round(g.area / w * 2) / 2

    book, over = defaultdict(dict), STRtree([g for _, g in areas])
    for f in sorted(points, key=lambda f: (bool((f["properties"]["UNITNUMBER"] or "").strip()), f["properties"]["OBJECTID"])):
        v = f["properties"]
        if v["STATUS"] != "Current" or not f["geometry"] or not (m := re.match(r"\d+(?:\s?[A-Z]\b|\s\d/\d)?", str(v["ADDRNUMBER"] or "").strip())):
            continue
        parts = [w for k in ("SSTRNAME", "SSTRSUFF", "SSTRDIR") if (w := (v[k] or "").strip())]
        name = " ".join([w.title() for w in parts[:1]] + [WORDS.get(w, w.title()) for w in parts[1:]]).replace("'S", "'s")
        name = spelled.get(key(name), name)
        n = re.sub(r"\s(?=[A-Z])", "", m[0])
        if n not in book[name]:
            at, lot = metres(f), lots.get(v["PARCELID"])
            here = sorted({areas[i][0] for i in over.query(at, predicate="intersects")})
            book[name][n] = [round(at.x), round(at.y), here, *((lot is not None and sides(lot, name)) or ())]

    def save(name, x):
        (folder / name).write_text(json.dumps(x, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")

    for k, t in tiles.items():
        save(f"{k}.json", t)
    order = lambda n: (int(re.match(r"\d+", n)[0]), n)
    save("addresses.json", {"zones": every, "streets": {s: [[n, *book[s][n]] for n in sorted(book[s], key=order)] for s in sorted(book)}})
    save("index.json", {**index, "zoning": {"credit": a.credit, "source": a.zoning, "downloaded": date.today().isoformat()}})
    print(f"{len(zoning):,} zones, {sum(map(len, book.values())):,} addresses on {len(book):,} streets, {sum(f.stat().st_size for f in folder.glob('*.json')) / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
