"""Download real buildings, streets, water and parks around a point, for the 3D view.

    pip install pyarrow shapely
    python -m app.fetch_map barrie -79.6903 44.3893 --radius 900 --name "Downtown Barrie"

Data comes from Overture Maps (https://overturemaps.org), open data made mostly from OpenStreetMap
under the ODbL licence, so the credit written into the file must stay visible beside the map.
The result, data/<slug>/surroundings.json, is plain GeoJSON. Any GeoJSON with building outlines and
heights, such as a City open data export, works in its place. See static/surroundings.js.
"""
import argparse
import json
import math
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .store import DATA_DIR

RELEASE = "2026-12-16.0"
CREDIT = "© OpenStreetMap contributors, Overture Maps Foundation"
ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary", "residential", "unclassified", "living_street", "service", "unknown"}
KEEP = {  # theme/type: extra columns
    "buildings/building": ["height", "num_floors"], "transportation/segment": ["subtype", "class"],
    "base/water": ["subtype", "class"], "base/land_use": ["subtype", "class"], "base/land": ["subtype", "class"],
}


def properties(kind: str, r: dict) -> dict | None:
    """The OpenStreetMap-style tags the page looks for, or None to leave the feature out."""
    name = (r["names"] or {}).get("primary")
    named = {"name": name} if name else {}
    if kind == "buildings/building":
        out = {"building": "yes"}
        if r["height"]:
            out["height"] = round(r["height"], 1)
        if r["num_floors"]:
            out["building:levels"] = r["num_floors"]
        return out
    if kind == "transportation/segment":
        if r["subtype"] == "rail":
            return {"railway": "rail"}
        return {"highway": r["class"], **named} if r["class"] in ROADS else None
    if kind == "base/water":
        return {"natural": "water", **named} if r["subtype"] != "human_made" else None
    if r["subtype"] in ("park", "forest") or r["class"] == "beach":
        return {"leisure": "park", **named} if r["class"] != "beach" else {"natural": "beach", **named}
    return {"natural": "tree"} if r["class"] == "tree" else None


def rounded(c):
    return [rounded(x) for x in c] if isinstance(c[0], (list, tuple)) else [round(c[0], 6), round(c[1], 6)]


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("slug")
    p.add_argument("lon", type=float)
    p.add_argument("lat", type=float)
    p.add_argument("--radius", type=float, default=900, help="metres")
    p.add_argument("--name", required=True, help="what to call this area")
    p.add_argument("--release", default=RELEASE)
    a = p.parse_args(argv)

    import os

    import pyarrow.fs as fs
    import pyarrow.parquet as pq
    from shapely import affinity, wkb
    from shapely.geometry import Point, mapping

    ky, kx = 110540, 111320 * math.cos(math.radians(a.lat))
    area = affinity.scale(Point(a.lon, a.lat).buffer(1, 24), a.radius / kx, a.radius / ky)
    x0, y0, x1, y1 = area.bounds
    s3 = fs.S3FileSystem(anonymous=True, region="us-west-2", proxy_options=os.environ.get("HTTPS_PROXY"))
    cols = ["xmin", "xmax", "ymin", "ymax"]

    def near(lo_x, hi_x, lo_y, hi_y):
        return lo_x <= x1 and hi_x >= x0 and lo_y <= y1 and hi_y >= y0

    def read(job):
        kind, path = job
        f = pq.ParquetFile(s3.open_input_file(path))
        ix = {f.metadata.schema.column(i).path: i for i in range(len(f.metadata.schema))}
        out = []
        for g in range(f.metadata.num_row_groups):
            s = [f.metadata.row_group(g).column(ix["bbox." + c]).statistics for c in cols]
            if not near(s[0].min, s[1].max, s[2].min, s[3].max):
                continue
            for r in f.read_row_group(g, columns=["geometry", "bbox", "names", *KEEP[kind]]).to_pylist():
                if not near(*(r["bbox"][c] for c in cols)) or not (props := properties(kind, r)):
                    continue
                shape = wkb.loads(r["geometry"])
                if props.get("building"):
                    if not area.contains(shape.centroid):
                        continue
                else:
                    shape = shape.intersection(area)
                    if not shape.is_empty and props.keys() & {"natural", "leisure"}:
                        shape = shape.simplify(1.5 / ky)
                for part in getattr(shape, "geoms", [shape]):
                    tree = props.get("natural") == "tree"
                    if part.is_empty or (part.geom_type == "Point") != tree:
                        continue
                    geo = mapping(part)
                    out.append({"type": "Feature", "properties": props,
                                "geometry": {"type": geo["type"], "coordinates": rounded(geo["coordinates"])}})
        return out

    jobs = []
    for kind in KEEP:
        theme, type_ = kind.split("/")
        where = f"overturemaps-us-west-2/release/{a.release}/theme={theme}/type={type_}"
        jobs += [(kind, x.path) for x in s3.get_file_info(fs.FileSelector(where))]
    with ThreadPoolExecutor(32) as pool:
        found = [x for part in pool.map(read, jobs) for x in part]
    found.sort(key=lambda x: json.dumps(x, sort_keys=True))
    out = DATA_DIR / a.slug / "surroundings.json"
    head = {"type": "FeatureCollection", "name": a.name, "credit": CREDIT, "source": f"Overture Maps {a.release}, ODbL 1.0",
            "center": [a.lon, a.lat]}
    # One feature per line keeps diffs readable.
    out.write_text(json.dumps(head, ensure_ascii=False)[:-1] + ', "features": [\n'
                   + ",\n".join(json.dumps(x, ensure_ascii=False, separators=(",", ":")) for x in found) + "\n]}\n", encoding="utf-8")
    print(Counter(next(iter(x["properties"])) for x in found), f"{out.stat().st_size // 1024} KB written to {out}")


if __name__ == "__main__":
    main()
