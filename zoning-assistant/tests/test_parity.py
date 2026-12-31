"""The page's engine.js must agree with engine.py."""
import json
import random
import shutil
import subprocess
from pathlib import Path

import pytest

from app.engine import Assumptions, Proposal, Site, check_proposal, feasibility
from app.store import load

ROOT = Path(__file__).resolve().parent.parent
JS = """
const E=require(process.argv[1]);const c=JSON.parse(require('fs').readFileSync(0,'utf8'));
console.log(JSON.stringify(c.map(x=>[E.feasibility(x.zone,x.site,x.assume),E.check(x.zone,x.site,x.proposal)])));
"""


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node.js")
def test_js_and_python_agree():
    rnd = random.Random(7)
    zones = list(load("sampleton").zones.values())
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
                     "frontage_m": maybe(round(rnd.uniform(5, 80), 1)), "depth_m": None},
            "assume": {"avg_unit_m2": rnd.choice([35, 75, 120]), "surface_parking": rnd.random() < 0.7},
            "proposal": {"units": maybe(rnd.randint(0, 40)), "storeys": maybe(rnd.randint(1, 9)),
                         "height_m": maybe(rnd.randint(3, 30)), "footprint_m2": maybe(rnd.randint(50, 900)),
                         "gfa_m2": maybe(rnd.randint(50, 6000)), "parking_spaces": maybe(rnd.randint(0, 40)),
                         "landscaped_m2": maybe(rnd.randint(0, 900))}})
    out = subprocess.run(["node", "-e", JS, str(ROOT / "static" / "engine.js")], input=json.dumps(cases),
                         capture_output=True, text=True, check=True)
    for c, (fj, cj) in zip(cases, json.loads(out.stdout), strict=True):
        site = Site(**c["site"])
        fp = feasibility(c["zone"], site, Assumptions(**c["assume"]))
        assert fj["max_units"] == fp["max_units"] and fj["binding"] == fp["binding"], c
        assert fj["parking_required"] == fp["parking_required"]
        key = lambda l: (l["rule"], l["max_units"], l["sections"])  # noqa: E731
        assert [key(x) for x in fj["limits"]] == [key(x) for x in fp["limits"]]
        assert [x["status"] for x in fj["lot_conformity"]] == [x["status"] for x in fp["lot_conformity"]]
        cp = check_proposal(c["zone"], site, Proposal(**c["proposal"]))
        assert cj["result"] == cp["result"]
        assert [x["status"] for x in cj["checks"]] == [x["status"] for x in cp["checks"]]
        for a, b in zip(cj["checks"], cp["checks"], strict=True):
            assert (a["shortfall"] or 0) == pytest.approx(b["shortfall"] or 0, abs=0.0051)
