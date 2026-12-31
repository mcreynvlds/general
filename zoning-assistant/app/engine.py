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

    def __post_init__(self):
        for name in ("lot_area_m2", "frontage_m", "depth_m"):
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
    "min_landscaped": "Minimum landscaped open space",
    "parking_per_unit": "Parking spaces per unit",
    "max_parking_coverage": "Maximum share of lot for surface parking",
}
PER_UNIT = {"min_lot_area_per_unit_m2", "min_frontage_per_unit_m"}  # divided by, so never zero
FRACTIONS = {"max_lot_coverage", "min_landscaped", "max_parking_coverage"}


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


def _storeys(r: _Rules, a: Assumptions) -> int | None:
    caps = []
    if r.v("max_storeys") is not None:
        caps.append(r.v("max_storeys"))
    if r.v("max_height_m") is not None:
        caps.append(_floor(r.v("max_height_m") / a.storey_height_m))
    return min(caps) if caps else None


def _footprint(r: _Rules, site: Site) -> tuple[float | None, list[str], str]:
    """Largest footprint, from lot coverage and the setback envelope."""
    options = []
    if r.v("max_lot_coverage") is not None:
        options.append((site.lot_area_m2 * r.v("max_lot_coverage"), r.s("max_lot_coverage"), "lot coverage"))
    yards = ("front_setback_m", "rear_setback_m", "side_setback_m")
    if site.frontage_m and all(r.v(k) is not None for k in yards):
        other_side = r.v("side_setback_2_m")
        width = max(0.0, site.frontage_m - r.v("side_setback_m") - (r.v("side_setback_m") if other_side is None else other_side))
        depth = max(0.0, site.depth_m - r.v("front_setback_m") - r.v("rear_setback_m"))
        options.append((width * depth, r.s(*yards, "side_setback_2_m"), "setbacks"))
    return min(options, key=lambda o: o[0]) if options else (None, [], "")


def feasibility(zone: dict, site: Site, a: Assumptions | None = None) -> dict:
    """How many units fit, which rule binds, and what could not be evaluated."""
    a = a or Assumptions()
    r = _Rules(zone)
    area = site.lot_area_m2
    caps: list[dict] = []
    missing: list[str] = []

    def cap(rule, units, sections, working, kind="bylaw"):
        caps.append({"rule": rule, "max_units": _floor(units), "sections": sections, "working": working, "kind": kind})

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
    if (v := r.v("max_fsi")) is not None:
        cap("Floor space index", area * v / gross, r.s("max_fsi"),
            f"{area:,.0f} m² × {v:g} ÷ {gross:.1f} m² gross per unit", "bylaw + assumptions")
    else:
        missing.append("Floor space index (none in dataset)")

    storeys = _storeys(r, a)
    fp, fp_sections, fp_by = _footprint(r, site)
    if storeys is None:
        missing.append("Building height (none in dataset)")
    if fp is None:
        missing.append("Building footprint (no coverage or setbacks in dataset, or frontage not given)")
    elif not site.frontage_m:
        missing.append("Setbacks (enter the lot frontage to include them)")
    if storeys is not None and fp is not None:
        cap("Building envelope", fp * storeys / gross,
            sorted({*fp_sections, *r.s("max_height_m", "max_storeys")}),
            f"{fp:,.0f} m² footprint (limited by {fp_by}) × {storeys} storeys ÷ {gross:.1f} m² gross per unit",
            "bylaw + assumptions")

    ratio = r.v("parking_per_unit")
    if ratio is None:
        missing.append("Parking (none in dataset)")
    elif a.surface_parking and storeys:
        # Building, parking and landscaping all have to fit on the lot. The space
        # count is rounded up, so solve by stepping down from the continuous answer.
        landscaped = r.v("min_landscaped") or 0
        usable = area * (1 - landscaped)
        share = r.v("max_parking_coverage")

        def fits(n):
            parking = _ceil(n * ratio) * a.parking_m2_per_space
            return n * gross / storeys + parking <= usable + EPS and (share is None or parking <= area * share + EPS)

        n = _floor(usable / (gross / storeys + ratio * a.parking_m2_per_space))
        while n and not fits(n):
            n -= 1
        cap("Surface parking fit", n, r.s("parking_per_unit", "min_landscaped", "max_parking_coverage"),
            f"{usable:,.0f} m² left after landscaping, shared by the building and "
            f"{ratio:g} spaces per unit at {a.parking_m2_per_space:g} m² each"
            + (f", with parking on at most {share:.0%} of the lot" if share is not None else ""), "bylaw + assumptions")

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

    failed = [c["rule"] for c in checks if c["status"] == "fail"]
    unknown = [c["rule"] for c in checks if c["status"] == "not provided"]
    return {
        "zone": zone["code"],
        "result": "does not comply" if failed else "incomplete" if unknown or not checks else "complies with the rules checked",
        "failed": failed,
        "not_provided": unknown,
        "checks": checks,
        "not_evaluated": [STANDARDS[k] for k in STANDARDS if k not in zone["standards"]]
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
