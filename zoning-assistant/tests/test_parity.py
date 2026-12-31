"""The page's engine.js must agree with engine.py and with the search in store.py."""
import json
import random
import shutil
import subprocess
from pathlib import Path

import pytest

from app.engine import Assumptions, Proposal, Site, best, check_proposal, feasibility
from app.store import load

ROOT = Path(__file__).resolve().parent.parent
FIXTURES = Path(__file__).parent / "data"
pytestmark = pytest.mark.skipif(not shutil.which("node"), reason="needs Node.js")


def town(slug):
    return load(slug) if slug == "barrie" else load(slug, FIXTURES)


def node(script, data):
    code = f"const E=require(process.argv[1]);const c=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log(JSON.stringify({script}))"
    out = subprocess.run(["node", "-e", code, str(ROOT / "static" / "engine.js")], input=json.dumps(data),
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


@pytest.mark.parametrize("slug", ["sampleton", "barrie"])
def test_js_and_python_agree(slug):
    rnd = random.Random(7)
    zones = list(town(slug).zones.values())
    # Thinned-out zones exercise the "rule not in dataset" paths.
    for z in list(zones):
        for _ in range(6):
            zones.append({**z, "standards": {k: v for k, v in z["standards"].items() if rnd.random() < 0.6}})
    zones.append({**zones[0], "standards": {"min_lot_area_per_unit_m2": {"value": 180, "section": "4.2"}}})
    cases = []
    for _ in range(1500):
        maybe = lambda v: v if rnd.random() < 0.8 else None  # noqa: E731
        cases.append({
            "zone": rnd.choice(zones),
            "site": {"lot_area_m2": rnd.choice([rnd.randint(1, 60) * 100, rnd.uniform(50, 6000)]),
                     "frontage_m": maybe(round(rnd.uniform(5, 80), 1)), "depth_m": None,
                     "homes_left": rnd.random() < 0.5, "homes_right": rnd.random() < 0.5, "homes_rear": rnd.random() < 0.5,
                     "street_width_m": rnd.choice([12, 20, 26, 36])},
            "assume": {"avg_unit_m2": rnd.choice([35, 75, 120]), "surface_parking": rnd.random() < 0.7,
                       "back_doors": rnd.choice([None, True, False])},
            "proposal": {"units": maybe(rnd.randint(0, 40)), "storeys": maybe(rnd.randint(1, 9)),
                         "height_m": maybe(rnd.randint(3, 30)), "footprint_m2": maybe(rnd.randint(50, 900)),
                         "gfa_m2": maybe(rnd.randint(50, 6000)), "parking_spaces": maybe(rnd.randint(0, 40)),
                         "landscaped_m2": maybe(rnd.randint(0, 900)), "amenity_m2": maybe(rnd.randint(0, 400)),
                         "shops_m2": maybe(rnd.randint(0, 900))}})
    out = node("c.map(x=>[E.feasibility(x.zone,x.site,x.assume),E.check(x.zone,x.site,x.proposal)])", cases)
    for c, (fj, cj) in zip(cases, out, strict=True):
        site = Site(**c["site"])
        fp = feasibility(c["zone"], site, Assumptions(**c["assume"]))
        assert fj["max_units"] == fp["max_units"] and fj["binding"] == fp["binding"], c
        assert fj["parking_required"] == fp["parking_required"]
        assert len(fj["not_evaluated"]) == len(fp["not_evaluated"])
        assert fj["storeys"] == fp["storeys"] and (fj["footprint_m2"] or 0) == pytest.approx(fp["footprint_m2"] or 0)
        key = lambda l: (l["rule"], l["max_units"], l["sections"])  # noqa: E731
        assert [key(x) for x in fj["limits"]] == [key(x) for x in fp["limits"]]
        assert [x["status"] for x in fj["lot_conformity"]] == [x["status"] for x in fp["lot_conformity"]]
        cp = check_proposal(c["zone"], site, Proposal(**c["proposal"]))
        assert cj["result"] == cp["result"]
        assert [x["status"] for x in cj["checks"]] == [x["status"] for x in cp["checks"]]
        for a, b in zip(cj["checks"], cp["checks"], strict=True):
            assert (a["shortfall"] or 0) == pytest.approx(b["shortfall"] or 0, abs=0.0051)


def test_best_building_type_agrees():
    b = load("barrie")
    cases = [{"options": b.options(code), "site": {"lot_area_m2": a, "frontage_m": w, "depth_m": None}}
             for code in dict.fromkeys(z["base"] for z in b.zones.values()) for a, w in ((300, 10), (720, 21), (1200, 30), (5000, 60))]
    got = node("c.map(x=>{const b=E.best(x.options,x.site);return [b.zone.code,b.r.max_units]})", cases)
    for c, g in zip(cases, got, strict=True):
        r = best(c["options"], Site(**c["site"]), Assumptions())
        assert g == [r["zone"], r["max_units"]], c


@pytest.mark.parametrize("slug", ["sampleton", "barrie"])
def test_search_agrees(slug):
    b = town(slug)
    path = ROOT / "evals" / "barrie.json" if slug == "barrie" else FIXTURES / slug / "questions.json"
    asked = [c["q"] for c in json.loads(path.read_text(encoding="utf-8"))]
    asked += ["1080 Lockhart Road", "SP-690", "5.3.6.1", "What does lot coverage mean?", "RA1-2 parking", "", "zzz"]
    got = node("c.asked.map(q=>E.search(c.sections,q,8,{exceptions:c.exceptions,zones:c.zones}).map(s=>s.section))",
               {"asked": asked, "sections": b.sections, "zones": list(b.zones.values()), "exceptions": b.meta.get("exceptions", "")})
    for q, g in zip(asked, got, strict=True):
        assert g == [s["section"] for s in b.search(q, 8)], q
