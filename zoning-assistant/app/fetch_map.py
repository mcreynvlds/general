"""Download a whole city's buildings, streets, water and parks for the 3D view, cut into small tiles.

    pip install pyarrow shapely
    python -m app.fetch_map barrie -79.6903 44.3893 --city Barrie --province CA-ON

The point is where the page opens. The page then loads only the tiles around the address someone picks.
Map data comes from Overture Maps (https://overturemaps.org), open data made mostly from OpenStreetMap under
the ODbL licence, so the credit written into index.json must stay visible beside the map.
app/fetch_zoning.py then adds the city's zones, addresses and lot sizes.

Files in data/<slug>/map: index.json and one <column>_<row>.json per square kilometre.
Positions are whole decimetres east and north of the tile's south-west corner, each point after the first
given as a step from the one before. See `join` in static/surroundings.js, which reads them back.
"""
import argparse
import json
import math
import os
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

from .store import DATA_DIR

RELEASE = "2026-12-16.0"
CREDIT = "© OpenStreetMap contributors, Overture Maps Foundation"
TILE = 1000  # metres
ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary", "residential", "unclassified", "living_street", "service", "unknown"}
KEEP = {  # theme/type: extra columns
    "buildings/building": ["names", "height", "num_floors"], "transportation/segment": ["names", "subtype", "class"],
    "base/water": ["subtype", "class"], "base/land_use": ["subtype", "class"], "base/land": ["subtype", "class"],
}


def kind_of(kind: str, r: dict) -> str | None:
    """Which list in the tile a feature belongs to, or None to leave it out."""
    if kind == "buildings/building":
        return "b"
    if kind == "transportation/segment":
        return "l" if r["subtype"] == "rail" else "r" if r["class"] in ROADS else None
    if kind == "base/water":
        return "w" if r["subtype"] != "human_made" else None
    if r["class"] == "beach":
        return "s"
    if r["subtype"] in ("park", "forest"):
        return "p"
    return "t" if r["class"] == "tree" else None


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("slug")
    p.add_argument("lon", type=float)
    p.add_argument("lat", type=float)
    p.add_argument("--city", required=True, help="name of the municipality in Overture's boundaries")
    p.add_argument("--province", required=True, help="such as CA-ON")
    p.add_argument("--release", default=RELEASE)
    a = p.parse_args(argv)

    import pyarrow.fs as fs
    import pyarrow.parquet as pq
    from shapely import affinity, wkb
    from shapely.geometry import box
    from shapely.ops import unary_union

    ky, kx = 110540, 111320 * math.cos(math.radians(a.lat))
    s3 = fs.S3FileSystem(anonymous=True, region="us-west-2", proxy_options=os.environ.get("HTTPS_PROXY"))
    cols = ["xmin", "xmax", "ymin", "ymax"]

    def files(kind):
        theme, type_ = kind.split("/")
        return [x.path for x in s3.get_file_info(fs.FileSelector(f"overturemaps-us-west-2/release/{a.release}/theme={theme}/type={type_}"))]

    def rows(path, want, bounds):
        """Rows of one file whose box touches bounds, skipping the parts of the file that can't."""
        x0, y0, x1, y1 = bounds
        f = pq.ParquetFile(s3.open_input_file(path))
        ix = {f.metadata.schema.column(i).path: i for i in range(len(f.metadata.schema))}
        for g in range(f.metadata.num_row_groups):
            s = [f.metadata.row_group(g).column(ix["bbox." + c]).statistics for c in cols]
            if s[0].min > x1 or s[1].max < x0 or s[2].min > y1 or s[3].max < y0:
                continue
            for r in f.read_row_group(g, columns=["geometry", "bbox", *want]).to_pylist():
                b = r["bbox"]
                if b["xmin"] <= x1 and b["xmax"] >= x0 and b["ymin"] <= y1 and b["ymax"] >= y0:
                    yield r

    def metres(shape):
        return affinity.affine_transform(shape, [kx, 0, 0, ky, -a.lon * kx, -a.lat * ky])

    def each(jobs, fn):
        with ThreadPoolExecutor(24) as pool:
            return [x for part in pool.map(fn, jobs) for x in part]

    here = (a.lon, a.lat, a.lon, a.lat)
    found = each(files("divisions/division_area"), lambda path: [
        r["geometry"] for r in rows(path, ["names", "subtype", "region", "class"], here)
        if r["names"]["primary"] == a.city and r["region"] == a.province and r["class"] == "land"])
    if not found:
        raise SystemExit(f"No boundary called {a.city} in {a.province} contains that point.")
    limits = unary_union([metres(wkb.loads(g)) for g in found]).simplify(5)
    x0, y0, x1, y1 = limits.bounds
    span = [(i, j) for i in range(math.floor(x0 / TILE), math.floor(x1 / TILE) + 1) for j in range(math.floor(y0 / TILE), math.floor(y1 / TILE) + 1)]
    cells = {c: box(c[0] * TILE, c[1] * TILE, (c[0] + 1) * TILE, (c[1] + 1) * TILE) for c in span}
    cells = {c: b for c, b in cells.items() if b.intersects(limits)}
    print(f"{a.city}: {limits.area / 1e6:.0f} km², {len(cells)} tiles", flush=True)
    around = (min(c[0] for c in cells) * TILE, min(c[1] for c in cells) * TILE, (max(c[0] for c in cells) + 1) * TILE, (max(c[1] for c in cells) + 1) * TILE)
    bounds = (a.lon + around[0] / kx, a.lat + around[1] / ky, a.lon + around[2] / kx, a.lat + around[3] / ky)

    def features(job):
        kind, path = job
        return [(kind, r, metres(wkb.loads(r.pop("geometry")))) for r in rows(path, KEEP[kind], bounds)]

    everything = each([(k, path) for k in KEEP for path in files(k)], features)

    def flat(coords, c):
        """One line or ring as [x, y, dx, dy, ...] in decimetres from the tile's corner."""
        out, px, py = [], c[0] * TILE * 10, c[1] * TILE * 10
        for q in coords:
            x, y = round(q[0] * 10), round(q[1] * 10)
            if not out or x != px or y != py:
                out += [x - px, y - py]
                px, py = x, y
        return out

    def parts(shape):
        return [g for g in getattr(shape, "geoms", [shape]) if not g.is_empty]

    def rings(poly, c):
        return [flat(r.coords[:-1], c) for r in (poly.exterior, *poly.interiors)]

    tiles = {c: defaultdict(list) for c in cells}
    names = {c: {} for c in cells}
    count, seen = 0, {}
    order = sorted(everything, key=lambda x: (x[0], x[2].wkb))
    for kind, r, shape in order:
        to = kind_of(kind, r)
        if not to:
            continue
        for g in parts(shape):
            if to in "bt":
                m = g.centroid
                c = (math.floor(m.x / TILE), math.floor(m.y / TILE))
                if c not in cells:
                    continue
                if to == "t":
                    if g.geom_type == "Point":
                        tiles[c]["t"].append(flat([(g.x, g.y)], c))
                elif g.geom_type == "Polygon" and g.area > 4:
                    # Zero means no height on record.
                    h = r["height"] or (r["num_floors"] or 0) * 3
                    tiles[c]["b"].append([round(h * 10), *rings(g.simplify(.15), c)])
                    count += 1
                continue
            for c, cell in cells.items():
                if not cell.intersects(g):
                    continue
                if to in "wps":
                    # Neighbouring tiles overlap by a hair, so no seam shows between them.
                    for q in parts(g.intersection(cell.buffer(.3)).simplify(1.5)):
                        if q.geom_type == "Polygon" and q.area > 20:
                            tiles[c][to].append(rings(q, c))
                        elif q.geom_type == "LineString" and to == "w":
                            tiles[c]["c"].append(flat(q.coords, c))
                elif g.geom_type == "LineString":
                    # A street goes whole into every tile it touches. Its number lets the page drop the repeats.
                    k = seen.setdefault(g.wkb, len(seen))
                    line = flat(g.simplify(.2).coords, c)
                    if to == "l":
                        tiles[c]["l"].append([k, line])
                    else:
                        name = (r["names"] or {}).get("primary") or ""
                        tiles[c]["r"].append([k, r["class"], names[c].setdefault(name, len(names[c])), line])

    out = DATA_DIR / a.slug / "map"
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*.json"):
        old.unlink()
    save = lambda name, x: (out / name).write_text(json.dumps(x, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    for c, t in tiles.items():
        save(f"{c[0]}_{c[1]}.json", {"names": list(names[c]), **{k: t[k] for k in "brlwpsct" if t[k]}})
    save("index.json", {"name": a.city, "credit": CREDIT, "source": f"Overture Maps {a.release}, ODbL 1.0",
                        "center": [a.lon, a.lat], "tile": TILE, "tiles": [f"{c[0]}_{c[1]}" for c in sorted(tiles)],
                        "limits": [rings(g, (0, 0)) for g in parts(limits)]})
    size = sum(f.stat().st_size for f in out.glob("*.json"))
    print(f"{count:,} buildings, {size / 1e6:.1f} MB in {out}")


if __name__ == "__main__":
    main()
