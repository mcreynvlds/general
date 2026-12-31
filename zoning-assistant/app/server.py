"""HTTP API and web page.  Run: uvicorn app.server:app --reload"""
from __future__ import annotations

import csv
import io
import re
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from . import assistant
from .engine import STANDARDS, Assumptions, Proposal, Site, amend, best, check_proposal, compare_zones, feasibility, with_change
from .store import DATA_DIR, Bylaw, load_all

ROOT = Path(__file__).resolve().parent.parent
BYLAWS = load_all()
MAX_ROWS = 5000

app = FastAPI(title="Homebase")

Pos = Field(default=None, gt=0, allow_inf_nan=False)
NonNeg = Field(default=None, ge=0, allow_inf_nan=False)


class SiteIn(BaseModel):
    lot_area_m2: float = Field(gt=0, le=1e8, allow_inf_nan=False)
    frontage_m: float | None = Pos
    depth_m: float | None = Pos
    homes_left: bool = True
    homes_right: bool = True
    homes_rear: bool = True
    street_width_m: float = Field(20, gt=0, le=200, allow_inf_nan=False)


class AssumptionsIn(BaseModel):
    avg_unit_m2: float = Field(75, gt=0, le=10_000)
    efficiency: float = Field(0.85, gt=0, le=1)
    storey_height_m: float = Field(3, gt=0, le=20)
    surface_parking: bool = True
    parking_m2_per_space: float = Field(30, gt=0, le=1000)
    back_doors: bool | None = None


class FeasibilityIn(BaseModel):
    zone: str
    site: SiteIn
    assumptions: AssumptionsIn = AssumptionsIn()


class CompareIn(BaseModel):
    site: SiteIn
    assumptions: AssumptionsIn = AssumptionsIn()


class ProposalIn(BaseModel):
    units: int | None = NonNeg
    storeys: int | None = NonNeg
    height_m: float | None = NonNeg
    footprint_m2: float | None = NonNeg
    gfa_m2: float | None = NonNeg
    parking_spaces: int | None = NonNeg
    landscaped_m2: float | None = NonNeg
    amenity_m2: float | None = NonNeg
    shops_m2: float | None = NonNeg


class CheckIn(BaseModel):
    zone: str
    site: SiteIn
    proposal: ProposalIn


class Turn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=8000)


class AskIn(BaseModel):
    question: str = Field(min_length=3, max_length=2000)
    history: list[Turn] = Field(default=[], max_length=20)
    context: str = Field(default="", max_length=14000)  # the lot on screen and passages from the person's own files


class PolicyIn(BaseModel):
    zone: str
    standard: str
    value: float = Field(ge=0, allow_inf_nan=False)


class PortfolioIn(BaseModel):
    csv: str = Field(max_length=2_000_000)
    assumptions: AssumptionsIn = AssumptionsIn()
    policy: PolicyIn | None = None


def bylaw_or_404(slug: str) -> Bylaw:
    if slug not in BYLAWS:
        raise HTTPException(404, f"No dataset {slug!r}")
    return BYLAWS[slug]


def zone_or_404(b: Bylaw, code: str) -> dict:
    try:
        return b.zone(code)
    except KeyError as e:
        raise HTTPException(404, e.args[0]) from e


@app.get("/")
def index():
    return FileResponse(ROOT / "static" / "index.html")


SCRIPTS = ("theme.js", "engine.js", "surroundings.js", "model.js", "library.js", "answers.js", "app.js", "vendor/three.min.js",
           "vendor/pdf.min.js", "vendor/pdf.worker.min.js")


@app.get("/{name}.js")
@app.get("/vendor/{name}.js")
def script(request: Request):
    name = request.url.path.lstrip("/")
    if name not in SCRIPTS:
        raise HTTPException(404)
    return FileResponse(ROOT / "static" / name, media_type="text/javascript")


# Map tiles, zoning and addresses, where someone has added them. See app/fetch_map.py and app/fetch_zoning.py.
MAPS = {s: p for s in BYLAWS if (p := DATA_DIR / s / "map").is_dir()}


@app.get("/{slug}-map/{name}.json")
def map_json(slug: str, name: str):
    if slug not in MAPS or not re.fullmatch(r"[a-z]+|-?\d+_-?\d+", name) or not (path := MAPS[slug] / f"{name}.json").exists():
        raise HTTPException(404)
    return FileResponse(path, media_type="application/json")


def page_data() -> list[dict]:
    """Everything the page needs. app/export.py writes the same thing to a file."""
    return [{"slug": s, **b.meta, **({"map": f"{s}-map"} if s in MAPS else {}), "sections": b.sections, "standards": STANDARDS, "zones": list(b.zones.values())}
            for s, b in BYLAWS.items()]


@app.get("/bylaws.json")
def bylaws_json():
    return page_data()


@app.get("/api/bylaws")
def bylaws():
    return [{"slug": s, **b.meta, "sections": len(b.sections), "standards": STANDARDS, "zones": list(b.zones.values())}
            for s, b in BYLAWS.items()]


@app.get("/api/{slug}/search")
def search(slug: str, q: str):
    return bylaw_or_404(slug).search(q, 8)


@app.post("/api/{slug}/feasibility")
def api_feasibility(slug: str, body: FeasibilityIn):
    b = bylaw_or_404(slug)
    return feasibility(zone_or_404(b, body.zone), Site(**body.site.model_dump()),
                       Assumptions(**body.assumptions.model_dump()))


@app.post("/api/{slug}/check")
def api_check(slug: str, body: CheckIn):
    b = bylaw_or_404(slug)
    return check_proposal(zone_or_404(b, body.zone), Site(**body.site.model_dump()), Proposal(**body.proposal.model_dump()))


@app.post("/api/{slug}/compare")
def api_compare(slug: str, body: CompareIn):
    b = bylaw_or_404(slug)
    return compare_zones(list(b.zones.values()), Site(**body.site.model_dump()), Assumptions(**body.assumptions.model_dump()))


@app.post("/api/{slug}/portfolio")
def api_portfolio(slug: str, body: PortfolioIn):
    """Zoned capacity for many lots, optionally before and after one rule change.

    Bad rows are reported, never dropped silently.
    """
    b = bylaw_or_404(slug)
    reader = csv.DictReader(io.StringIO(body.csv.lstrip("\ufeff").strip()), skipinitialspace=True)
    if missing := {"id", "zone", "lot_area_m2"} - set(reader.fieldnames or []):
        raise HTTPException(422, f"CSV is missing columns: {', '.join(sorted(missing))}")
    a = Assumptions(**body.assumptions.model_dump())
    policy = None
    if body.policy:
        try:
            policy = (zone_or_404(b, body.policy.zone), body.policy.standard, body.policy.value)
            with_change(*policy)
        except ValueError as e:
            raise HTTPException(422, str(e)) from e

    def num(row, key):
        raw = (row.get(key) or "").strip()
        return float(raw) if raw else None

    rows, errors = [], []
    for line, row in enumerate(reader, 2):
        if line > MAX_ROWS + 1:
            raise HTTPException(422, f"At most {MAX_ROWS} lots at a time")
        try:
            area = num(row, "lot_area_m2")
            if area is None:
                raise ValueError("lot_area_m2 is empty")
            existing = num(row, "existing_units")
            if existing is not None and not (existing >= 0 and existing == int(existing)):
                raise ValueError("existing_units must be a whole number")
            options = b.options(row["zone"] or "")
            site = Site(area, num(row, "frontage_m"), num(row, "depth_m"))
            f = best(options, site, a)
            after = f
            if policy:
                after = best(amend(options, *policy), site, a)
        except (ValueError, KeyError, OverflowError) as e:
            errors.append({"line": line, "id": row.get("id"), "error": str(e.args[0])})
            continue
        cap = f["max_units"]
        rows.append({
            "id": row["id"], "zone": f["zone"], "base": options[0]["base"], "max_units": cap, "binding": f["binding"],
            "lot_conforms": f["lot_conforms"], "existing_units": None if existing is None else int(existing),
            "additional": None if cap is None or existing is None else max(0, cap - int(existing)),
            "max_units_after": after["max_units"], "binding_after": after["binding"],
        })
    binding: dict[str, int] = {}
    for r in rows:
        for rule in r["binding"]:
            binding[rule] = binding.get(rule, 0) + 1
    before = sum(r["max_units"] or 0 for r in rows)
    return {
        "rows": rows, "errors": errors,
        "total_max_units": before,
        "total_additional": sum(r["additional"] or 0 for r in rows),
        "lots_without_existing_units": sum(r["existing_units"] is None for r in rows),
        "lots_not_conforming": sum(r["lot_conforms"] is False for r in rows),
        "binding_counts": dict(sorted(binding.items(), key=lambda kv: -kv[1])),
        "policy": None if not policy else {
            "total_after": sum(r["max_units_after"] or 0 for r in rows),
            "change": sum(r["max_units_after"] or 0 for r in rows) - before,
            "lots_affected": sum(r["max_units_after"] != r["max_units"] for r in rows),
            # Lots in the zone where another rule stops the change from adding units.
            "lots_unmoved_in_zone": sum(r["base"] == policy[0]["base"] and r["max_units_after"] == r["max_units"] for r in rows),
        },
    }


@app.post("/api/{slug}/ask")
def api_ask(slug: str, body: AskIn):
    b = bylaw_or_404(slug)
    try:
        return {"mode": "ai", **assistant.ask(b, body.question, [t.model_dump() for t in body.history], context=body.context)}
    except assistant.AssistantUnavailable as e:
        # Still useful without AI: show the matching bylaw text itself.
        return {"mode": "search", "notice": str(e), "sources": b.search(body.question, 5)}
