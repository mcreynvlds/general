"""Deterministic zoning maths. No AI in here, on purpose.

Every limit carries the bylaw section it came from. Anything the dataset does not
contain is reported as "not evaluated", never silently treated as "no limit".
"""
from __future__ import annotations

import math
from dataclasses import asdict, dataclass

SQM_PER_HA = 10_000
EPS = 1e-9


@dataclass
class Site:
    lot_area_m2: float
    frontage_m: float | None = None
    depth_m: float | None = None
    # Residential lots next door, as seen from the street. Assumed on every side unless told otherwise.
    homes_left: bool = True
    homes_right: bool = True
    homes_rear: bool = True
    street_width_m: float = 20.0  # street allowance, property line to property line

    def __post_init__(self):
        for name in ("lot_area_m2", "frontage_m", "depth_m", "street_width_m"):
            v = getattr(self, name)
            if v is not None and not (math.isfinite(v) and v > 0):
                raise ValueError(f"{name} must be a positive number")
        if self.depth_m is None and self.frontage_m:
            self.depth_m = self.lot_area_m2 / self.frontage_m


@dataclass
class Assumptions:
    """Design assumptions. These are NOT bylaw rules; users can change them."""

    avg_unit_m2: float = 75.0
    efficiency: float = 0.85  # net unit area / gross floor area
    storey_height_m: float = 3.0
    surface_parking: bool = True
    parking_m2_per_space: float = 30.0  # stall plus share of aisle
    back_doors: bool | None = None  # homes at ground level have a second way out. None: whatever is usual for the building type

    def __post_init__(self):
        for name in ("avg_unit_m2", "efficiency", "storey_height_m", "parking_m2_per_space"):
            v = getattr(self, name)
            if not (math.isfinite(v) and v > 0):
                raise ValueError(f"{name} must be a positive number")
        if self.efficiency > 1:
            raise ValueError("efficiency must be at most 1")

    @property
    def gross_per_unit(self) -> float:
        return self.avg_unit_m2 / self.efficiency


@dataclass
class Proposal:
    units: int | None = None
    storeys: int | None = None
    height_m: float | None = None
    footprint_m2: float | None = None
    gfa_m2: float | None = None
    parking_spaces: int | None = None
    landscaped_m2: float | None = None
    amenity_m2: float | None = None
    shops_m2: float | None = None


STANDARDS = {
    "max_units_per_lot": "Maximum units per lot",
    "max_density_uph": "Maximum density (units/ha)",
    "min_lot_area_per_unit_m2": "Minimum lot area per unit (m²)",
    "min_frontage_per_unit_m": "Minimum lot frontage per unit (m)",
    "max_fsi": "Maximum floor space index",
    "max_lot_coverage": "Maximum lot coverage",
    "max_height_m": "Maximum height (m)",
    "max_storeys": "Maximum storeys",
    "min_lot_area_m2": "Minimum lot area (m²)",
    "min_frontage_m": "Minimum lot frontage (m)",
    "front_setback_m": "Front yard setback (m)",
    "rear_setback_m": "Rear yard setback (m)",
    "side_setback_m": "Interior side yard setback (m)",
    "side_setback_2_m": "Opposite side yard setback, if different (m)",
    "side_setback_homes_m": "Side yard beside residential lots (m)",
    "rear_setback_homes_m": "Rear yard beside residential lots (m)",
    "ground_floor_m": "Minimum ground floor height (m)",
    "front_step_row": "Front steps back above this share of the street width",
    "rear_step_m": "Rear steps back above (m)",
    "all_step_row": "All sides step back above this share of the street width",
    "step_over_storeys": "Step-backs apply over this many storeys",
    "street_wall_m": "Maximum height within 5 m of the street (m)",
    "front_band_share": "Maximum share of frontage built within 5 m of the street",
    "min_shops_ground": "Minimum share of ground floor for shops or services",
    "min_shops_lot": "Minimum share of lot covered by commercial uses",
    "min_landscaped": "Minimum landscaped open space",
    "parking_per_unit": "Parking spaces per unit",
    "max_parking_coverage": "Maximum share of lot for surface parking",
    "max_front_paving": "Maximum share of front yard for driveway and parking",
    "parking_buffer_m": "Landscaped strip between parking and residential lots (m)",
    "lot_edge_buffer_m": "Landscaped strip along side and rear lot lines (m)",
    "home_buffer_m": "Landscaped strip beside residential lots (m)",
    "ground_amenity_per_unit_m2": "Outdoor amenity area per unit, in one place (m²)",
    "amenity_per_unit_m2": "Amenity area per unit, balconies and roof included (m²)",
    "amenity_over_units": "Amenity area applies over this many units",
    "exit_yard_m": "Landscaped depth outside a ground-floor back door (m)",
    "private_road_m": "Width of the internal private road (m)",
}
PER_UNIT = {"min_lot_area_per_unit_m2", "min_frontage_per_unit_m"}  # divided by, so never zero
FRACTIONS = {"max_lot_coverage", "min_landscaped", "max_parking_coverage", "max_front_paving", "front_step_row", "all_step_row",
             "front_band_share", "min_shops_ground", "min_shops_lot"}
# Rules about where things sit on the lot. A list of totals for a building can't show whether they are met.
LAYOUT = ("front_step_row", "rear_step_m", "all_step_row", "street_wall_m", "front_band_share", "max_front_paving", "parking_buffer_m",
          "lot_edge_buffer_m", "home_buffer_m", "exit_yard_m", "private_road_m", "ground_floor_m")
AMENITY = ("ground_amenity_per_unit_m2", "amenity_per_unit_m2", "amenity_over_units")


def _floor(x: float) -> int:
    return max(0, math.floor(x + EPS))


def _ceil(x: float) -> int:
    return math.ceil(x - EPS)


class _Rules:
    def __init__(self, zone: dict):
        self.std = zone["standards"]

    def v(self, key):
        return self.std[key]["value"] if key in self.std else None

    def s(self, *keys):
        return sorted({self.std[k]["section"] for k in keys if k in self.std})


BAND = 5.0  # street-wall rules measure the first 5 m of the lot
STEP = 3.0  # step-backs are at least 3 m each
YARDS = ("front_setback_m", "rear_setback_m", "side_setback_m")
STRIPS = ("lot_edge_buffer_m", "home_buffer_m", "parking_buffer_m")
STEPS = ("front_step_row", "rear_step_m", "all_step_row", "step_over_storeys", "street_wall_m", "front_band_share")


def _step(back: float, over: float) -> float:
    """How far a floor stands back when it rises `over` metres above where a 45 degree plane starts."""
    return back if over <= back + EPS else max(back + STEP, over)


def _shape(r: _Rules, site: Site, a: Assumptions) -> dict:
    """Yards, and the area each storey can have once coverage, yards and step-backs are taken off."""
    ground = max(r.v("ground_floor_m") or 0, a.storey_height_m)
    caps = [] if r.v("max_storeys") is None else [int(r.v("max_storeys"))]
    if (h := r.v("max_height_m")) is not None:
        caps.append(0 if h + EPS < ground else 1 + _floor((h - ground) / a.storey_height_m))
    storeys = min(caps) if caps else None
    share = r.v("max_lot_coverage")
    cover = None if share is None else site.lot_area_m2 * share
    out = {"storeys": storeys, "plates": None, "by": "lot coverage", "sections": r.s("max_lot_coverage"), "yards": None}
    if site.frontage_m and all(r.v(k) is not None for k in YARDS):
        w, d, edge = site.frontage_m, site.depth_m, r.v("lot_edge_buffer_m") or 0

        def yard(key, homes, other=None):
            base = r.v(key) if other is None else other
            if homes:
                beside = r.v(key.replace("_m", "_homes_m"))
                base = max(base if beside is None else beside, r.v("home_buffer_m") or 0)
            return max(base, edge)

        y = {"front": r.v("front_setback_m"), "rear": yard("rear_setback_m", site.homes_rear),
             "left": yard("side_setback_m", site.homes_left),
             "right": max(yard("side_setback_m", site.homes_right, r.v("side_setback_2_m")), r.v("private_road_m") or 0)}
        out["yards"] = y
        row = r.v("all_step_row")

        def plates(n):
            areas, front, rear, side = [], 0.0, 0.0, 0.0
            for i in range(n):
                top = ground + i * a.storey_height_m
                if (v := r.v("front_step_row")) is not None:
                    front = _step(front, top - v * site.street_width_m)
                if (v := r.v("rear_step_m")) is not None:
                    rear = _step(rear, top - v)
                if row is not None and n > (r.v("step_over_storeys") or 0):
                    front = rear = side = _step(side, top - row * site.street_width_m)
                f = y["front"] + front
                if (v := r.v("street_wall_m")) is not None and top > v + EPS:
                    f = max(f, BAND)
                width, depth = max(0.0, w - y["left"] - y["right"] - 2 * side), max(0.0, d - f - y["rear"] - rear)
                area = width * depth
                if (v := r.v("front_band_share")) is not None:
                    area -= max(0.0, width - v * w) * min(depth, max(0.0, BAND - f))
                areas.append(area)
            return areas

        if storeys:
            tries = [plates(n) for n in (range(1, storeys + 1) if row is not None else (storeys,))]
            areas = max(tries, key=lambda t: round(sum(t), 6))
            while len(areas) > 1 and areas[-1] <= EPS < areas[0]:
                areas.pop()
            if cover is None or areas[0] <= cover:
                out.update(by="setbacks", sections=r.s(*YARDS, "side_setback_2_m", "side_setback_homes_m", "rear_setback_homes_m",
                                                      "private_road_m", "lot_edge_buffer_m", "home_buffer_m"))
            out["plates"] = areas if cover is None else [min(x, cover) for x in areas]
            out["storeys"] = len(areas)
            out["sections"] += r.s(*STEPS)
    elif cover is not None and storeys:
        out["plates"] = [cover] * storeys
    return out


def feasibility(zone: dict, site: Site, a: Assumptions | None = None) -> dict:
    """How many units fit, which rule binds, and what could not be evaluated."""
    a = a or Assumptions()
    r = _Rules(zone)
    area = site.lot_area_m2
    caps: list[dict] = []
    missing: list[str] = []

    def cap(rule, units, sections, working, kind="bylaw"):
        caps.append({"rule": rule, "max_units": _floor(units), "sections": sorted(set(sections)), "working": working, "kind": kind})

    if (v := r.v("max_units_per_lot")) is not None:
        cap("Units per lot", v, r.s("max_units_per_lot"), f"{v:g} per lot")
    if (v := r.v("max_density_uph")) is not None:
        cap("Density", area / SQM_PER_HA * v, r.s("max_density_uph"), f"{area:,.0f} m² ÷ 10,000 × {v:g} units/ha")
    if (v := r.v("min_lot_area_per_unit_m2")) is not None:
        cap("Lot area per unit", area / v, r.s("min_lot_area_per_unit_m2"), f"{area:,.0f} m² ÷ {v:g} m² per unit")
    if (v := r.v("min_frontage_per_unit_m")) is not None:
        if site.frontage_m:
            cap("Frontage per unit", site.frontage_m / v, r.s("min_frontage_per_unit_m"), f"{site.frontage_m:g} m ÷ {v:g} m per unit")
        else:
            missing.append("Frontage per unit (enter the lot frontage to include it)")
    if not caps:
        missing.append("No direct unit or density limit in the dataset for this zone")

    gross = a.gross_per_unit
    shape = _shape(r, site, a)
    storeys, plates = shape["storeys"], shape["plates"]
    solid = bool(plates and plates[0] > EPS)
    # Floors above a step-back are smaller, so a building counts as this many full storeys.
    full = sum(plates) / plates[0] if solid else storeys or 0
    shop_floor, shop_lot = r.v("min_shops_ground") or 0, (r.v("min_shops_lot") or 0) * area
    shops = r.s("min_shops_ground", "min_shops_lot")

    if (v := r.v("max_fsi")) is not None:
        homes = (area * v - shop_lot) * (1 - shop_floor / full if full else 1)
        cap("Floor space index", max(0.0, homes) / gross, r.s("max_fsi") + shops,
            f"{area:,.0f} m² × {v:g}" + (f" less {area * v - homes:,.0f} m² of shops" if shops else "") + f" ÷ {gross:.1f} m² gross per unit",
            "bylaw + assumptions")
    else:
        missing.append("Floor space index (none in dataset)")
    if storeys is None:
        missing.append("Building height (none in dataset)")
    if plates is None and storeys != 0:
        missing.append("Building footprint (no coverage or setbacks in dataset, or frontage not given)")
    if not site.frontage_m and any(r.v(k) is not None for k in (*YARDS, *STRIPS, *STEPS, "private_road_m", "max_front_paving")):
        missing.append("Setbacks, landscaped strips and step-backs (enter the lot frontage to include them)")
    if plates is not None or storeys == 0:
        plates = plates or [0.0]
        taken = max(shop_floor * plates[0], shop_lot)
        even = max(plates) - min(plates) < 1
        # Shops that must cover more of the lot than the yards leave free can't be built, and nor can homes above them.
        fits_shops = shop_lot <= plates[0] + EPS
        cap("Building envelope", max(0.0, sum(plates) - taken) / gross if fits_shops else 0, shape["sections"] + r.s("max_height_m", "max_storeys", "ground_floor_m") + shops,
            f"Shops must cover {shop_lot:,.0f} m² of the lot, but there is room for only {plates[0]:,.0f} m² of building" if not fits_shops else
            (f"{plates[0]:,.0f} m² footprint (limited by {shape['by']}) × {storeys} storeys" if even else
             f"{sum(plates):,.0f} m² over {storeys} storeys, from {plates[0]:,.0f} m² at the ground to {plates[-1]:,.0f} m² at the top")
            + (f", less {taken:,.0f} m² of shops" if shops else "") + f", ÷ {gross:.1f} m² gross per unit", "bylaw + assumptions")

    ratio = r.v("parking_per_unit")
    surface = a.surface_parking and ratio is not None
    if ratio is None:
        missing.append("Parking (none in dataset)")
    ground_keys = ("min_landscaped", *STRIPS, "max_front_paving", "ground_amenity_per_unit_m2", "exit_yard_m", "private_road_m")
    if storeys and full > shop_floor and (surface or r.s(*ground_keys)):
        w, d, y = site.frontage_m, site.depth_m, shape["yards"]
        usual = zone.get("back_doors")
        back_doors = bool(usual) if a.back_doors is None else a.back_doors
        # A back door in a townhouse is as wide as the home. Elsewhere only the ground-floor homes have one.
        door, per_door = (math.sqrt(gross / full), 1) if usual == "every home" else (math.sqrt(a.avg_unit_m2), storeys)

        def ground(n):
            """Square metres of the lot that n homes use up, by purpose."""
            building = max(shop_lot, (n * gross + shop_lot) / (full - shop_floor))
            spaces = _ceil(n * ratio) if surface else 0
            parking = spaces * a.parking_m2_per_space
            strips = paved = road = 0.0
            if w:
                def strip(homes):
                    """Width of the strip along a whole lot line, and of the one needed only beside parking."""
                    return (max(r.v("lot_edge_buffer_m") or 0, (r.v("home_buffer_m") or 0) if homes else 0),
                            (r.v("parking_buffer_m") or 0) if homes and spaces > 4 else 0)
                back = max(strip(site.homes_rear))
                strips = back * w + sum(max(whole * (d - back), beside * min(d - back, parking / w))
                                        for whole, beside in (strip(site.homes_left), strip(site.homes_right)))
                paved = (1 - (r.v("max_front_paving") if r.v("max_front_paving") is not None else 1)) * (r.v("front_setback_m") or 0) * w
                if y and (v := r.v("private_road_m")):
                    road = v * min(d, y["front"] + building / max(1.0, w - y["left"] - y["right"]))
            doors = _ceil(n / per_door) * (r.v("exit_yard_m") or 0) * door if back_doors else 0
            green = max((r.v("min_landscaped") or 0) * area, strips + paved + (r.v("ground_amenity_per_unit_m2") or 0) * n) + doors
            return building, spaces, parking, green, road

        share = r.v("max_parking_coverage")

        def fits(n):
            building, _, parking, green, road = ground(n)
            return building + parking + green + road <= area + EPS and (share is None or parking <= area * share + EPS)

        # Every part grows with n, so the largest n that fits can be found by halving.
        n, over = 0, _floor(area * full / gross) + 1
        while over - n > 1:
            mid = (n + over) // 2
            n, over = (mid, over) if fits(mid) else (n, mid)
        building, spaces, parking, green, road = ground(n)
        cap("Surface parking fit" if surface else "Open space fit", n,
            r.s("parking_per_unit", "max_parking_coverage") * surface + r.s(*(k for k in ground_keys if k != "exit_yard_m" or back_doors)) + shops,
            f"At {n} units: building {building:,.0f} m², " + (f"{spaces} parking spaces {parking:,.0f} m², " if surface else "")
            + f"landscaping {green:,.0f} m²" + (f", private road {road:,.0f} m²" if road else "") + f", on a {area:,.0f} m² lot"
            + (f", with parking on at most {share:.0%} of it" if surface and share is not None else ""), "bylaw + assumptions")

    conformity = []
    for key, actual, label in (("min_lot_area_m2", area, "Lot area"), ("min_frontage_m", site.frontage_m, "Lot frontage")):
        need = r.v(key)
        if need is None:
            missing.append(f"{label} minimum (none in dataset)")
        elif actual is None:
            conformity.append({"rule": label, "required": need, "actual": None, "status": "unknown", "sections": r.s(key)})
        else:
            conformity.append({"rule": label, "required": need, "actual": round(actual, 2),
                               "status": "pass" if actual + EPS >= need else "fail", "sections": r.s(key)})

    caps.sort(key=lambda c: c["max_units"])
    best = caps[0]["max_units"] if caps else None
    return {
        "zone": zone["code"],
        "zone_name": zone["name"],
        "max_units": best,
        "binding": [c["rule"] for c in caps if c["max_units"] == best],
        "limits": caps,
        "lot_conformity": conformity,
        "lot_conforms": all(c["status"] == "pass" for c in conformity) if conformity else None,
        "parking_required": _ceil(best * ratio) if best is not None and ratio is not None else None,
        "net_density_uph": round(best / area * SQM_PER_HA, 1) if best is not None else None,
        "not_evaluated": missing + zone.get("not_modelled", []),
        "notes": zone.get("notes", []),
        "site": asdict(site),
        "assumptions": asdict(a),
        "storeys": storeys,
        "footprint_m2": plates[0] if plates else None,
    }


def check_proposal(zone: dict, site: Site, p: Proposal) -> dict:
    """Compare a specific building with each rule."""
    r = _Rules(zone)
    area = site.lot_area_m2
    checks = []

    def add(key, label, limit, proposed, is_max, unit=""):
        if limit is None:
            return
        row = {"rule": label, "requirement": f"{'max' if is_max else 'min'} {round(limit, 2):g}{unit}",
               "proposed": proposed, "sections": r.s(key)}
        if proposed is None:
            row.update(status="not provided", shortfall=None)
        else:
            gap = proposed - limit if is_max else limit - proposed
            row.update(proposed=round(proposed, 2), status="fail" if gap > EPS else "pass",
                       shortfall=round(gap, 2) if gap > EPS else None)
        checks.append(row)

    units = p.units
    height = p.height_m
    per = r.v("min_lot_area_per_unit_m2")
    ratio = r.v("parking_per_unit")
    add("min_lot_area_m2", "Lot area", r.v("min_lot_area_m2"), area, False, " m²")
    add("min_frontage_m", "Lot frontage", r.v("min_frontage_m"), site.frontage_m, False, " m")
    add("max_units_per_lot", "Units per lot", r.v("max_units_per_lot"), units, True)
    add("max_density_uph", "Density", r.v("max_density_uph"), units / area * SQM_PER_HA if units is not None else None, True, " units/ha")
    add("min_lot_area_per_unit_m2", "Lot area per unit", per, area / units if units else None, False, " m²")
    add("min_frontage_per_unit_m", "Frontage per unit", r.v("min_frontage_per_unit_m"),
        site.frontage_m / units if units and site.frontage_m else None, False, " m")
    add("max_storeys", "Storeys", r.v("max_storeys"), p.storeys, True)
    add("max_height_m", "Height", r.v("max_height_m"), height, True, " m")
    cov = r.v("max_lot_coverage")
    add("max_lot_coverage", "Lot coverage", cov * 100 if cov is not None else None,
        p.footprint_m2 / area * 100 if p.footprint_m2 is not None else None, True, "%")
    add("max_fsi", "Floor space index", r.v("max_fsi"), p.gfa_m2 / area if p.gfa_m2 is not None else None, True)
    land = r.v("min_landscaped")
    add("min_landscaped", "Landscaped open space", land * 100 if land is not None else None,
        p.landscaped_m2 / area * 100 if p.landscaped_m2 is not None else None, False, "%")
    if ratio is not None and units is not None:
        add("parking_per_unit", "Parking spaces", _ceil(units * ratio), p.parking_spaces, False)
    for key in ("ground_amenity_per_unit_m2", "amenity_per_unit_m2"):
        if (v := r.v(key)) is not None and units is not None and units > (r.v("amenity_over_units") or 0):
            add(key, "Amenity area", v * units, p.amenity_m2, False, " m²")
    if (v := r.v("min_shops_ground")) is not None and p.footprint_m2 is not None:
        add("min_shops_ground", "Shops or services", v * p.footprint_m2, p.shops_m2, False, " m²")
    if (v := r.v("min_shops_lot")) is not None:
        add("min_shops_lot", "Shops or services", v * area, p.shops_m2, False, " m²")

    failed = [c["rule"] for c in checks if c["status"] == "fail"]
    unknown = [c["rule"] for c in checks if c["status"] == "not provided"]
    return {
        "zone": zone["code"],
        "result": "does not comply" if failed else "incomplete" if unknown or not checks else "complies with the rules checked",
        "failed": failed,
        "not_provided": unknown,
        "checks": checks,
        "not_evaluated": [STANDARDS[k] for k in LAYOUT if k in zone["standards"]]
        + ["Setbacks of the proposed building (check against a site plan)"]
        + (["Share of the lot covered by parking"] if "max_parking_coverage" in zone["standards"] else [])
        + zone.get("not_modelled", []),
    }


def compare_zones(zones: list[dict], site: Site, a: Assumptions | None = None) -> list[dict]:
    """Same lot under each zone, best yield first: a quick rezoning-upside view."""
    rows = [feasibility(z, site, a) for z in zones]
    return sorted(rows, key=lambda x: (x["max_units"] is None, -(x["max_units"] or 0)))


def best(options: list[dict], site: Site, a: Assumptions | None = None) -> dict:
    """The highest yield among a zone's building types, for when only the zone is known."""
    return compare_zones(options, site, a)[0]


def with_change(zone: dict, standard: str, value: float) -> dict:
    """Copy of a zone with one standard changed, for "what if we amended this rule?"."""
    if standard not in zone["standards"]:
        raise ValueError(f"{zone['code']} has no {standard} to change")
    if standard in PER_UNIT and value <= 0:
        raise ValueError(f"{standard} must be above zero")
    if standard in FRACTIONS and value > 1:
        raise ValueError(f"{standard} is a fraction: write 0.35, not 35")
    rule = {**zone["standards"][standard], "value": value}
    return {**zone, "standards": {**zone["standards"], standard: rule}}


def amend(options: list[dict], zone: dict, standard: str, value: float) -> list[dict]:
    """Building types after one rule in `zone` changes. Types of the same zone that share the rule change with it."""
    changed = with_change(zone, standard, value)["standards"][standard]
    old = zone["standards"][standard]
    return [{**z, "standards": {**z["standards"], standard: changed}}
            if z.get("base") == zone.get("base") and z["standards"].get(standard) == old else z for z in options]
