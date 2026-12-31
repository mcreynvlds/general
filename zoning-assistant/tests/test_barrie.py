"""The transcribed Barrie numbers, held against the bylaw text and against sums done by hand."""
import json
import re
import shutil
import subprocess

import pytest

from app.engine import STANDARDS, Assumptions, Site, amend, best, feasibility
from app.store import DATA_DIR, load

B = load("barrie")
WORDS = {3: "three", 4: "four"}


def written(key, value):
    """The ways the bylaw might write a value."""
    out = {f"{value:g}", f"{value:.1f}"}
    if value <= 1 or key == "max_fsi":
        out.add(f"{value * 100:g}")
    if value in WORDS:
        out.add(WORDS[value])
    return out


@pytest.mark.parametrize("code", [z["code"] for z in B.zones.values()])
def test_every_number_appears_in_the_section_it_cites(code):
    for key, rule in B.zone(code)["standards"].items():
        text = B.by_section[rule["section"]]["text"].lower()
        # A dash in the downtown and mixed use tables means no yard is required.
        if rule["value"] == 0 and rule["section"] in ("5.4.3.1", "6.3.1"):
            continue
        found = any(re.search(rf"(?<![\d.]){re.escape(w)}(?!\d|\.\d)", text) for w in written(key, rule["value"]))
        assert found, f"{key} {rule['value']} is not in s. {rule['section']}"


def test_every_section_named_in_a_note_exists():
    for z in B.zones.values():
        for note in z["notes"] + z["not_modelled"]:
            for ref in re.findall(r"\(s\. ([^)]+)\)", note):
                for n in [ref] if ref in B.by_section else re.findall(r"\d+(?:\.\d+)+", ref):
                    assert n in B.by_section, (z["code"], note)


def units(code, area, frontage, **assume):
    return feasibility(B.zone(code), Site(area, frontage), Assumptions(**assume))


def test_worked_examples():
    # 1,200 m² = 0.12 ha x 53 = 6.36
    r = units("RM2 walk-up", 1200, 30)
    assert (r["max_units"], r["binding"]) == (6, ["Density"])
    # 4 per lot, whatever the size
    assert units("R3", 5000, 60)["max_units"] == 4
    # 33 m / 6 m per home = 5.5; 1,000 m² / 200 m² = 5
    r = units("RM2 street", 1000, 33)
    assert (r["max_units"], set(r["binding"])) == (5, {"Lot area per unit", "Frontage per unit"})
    # 22 m / 5.5 m per home
    assert units("RM3 back-to-back", 900, 22, surface_parking=False)["max_units"] == 4


def test_a_zone_is_as_good_as_its_best_building_type():
    r = best(B.options("rm2"), Site(1200, 30), Assumptions())
    assert (r["zone"], r["max_units"]) == ("RM2 walk-up", 6)
    with pytest.raises(KeyError, match="RM2 street"):
        B.zone("RM2")


def test_a_rule_change_covers_every_building_type_that_shares_it():
    # s. 5.2.5.1 caps walk-ups and stacked townhouses at the same 53 per hectare.
    after = {z["code"]: z["standards"].get("max_density_uph", {}).get("value") for z in amend(B.options("RM2"), B.zone("RM2 walk-up"), "max_density_uph", 80)}
    assert after == {"RM2 walk-up": 80, "RM2 stacked": 80, "RM2 block": 40, "RM2 street": None, "RM2 small": None}


def test_small_lots_fail_the_minimums():
    rows = {c["rule"]: c for c in units("R1", 450, 15)["lot_conformity"]}
    assert {c["status"] for c in rows.values()} == {"fail"} and len(rows) == 2


def test_rules_left_out_are_reported():
    for z in B.zones.values():
        assert set(z["not_modelled"]) <= set(feasibility(z, Site(1200, 30))["not_evaluated"])
        assert set(z["standards"]) <= set(STANDARDS)


@pytest.mark.parametrize("query,section", [
    ("1080 Lockhart Road", "13.1.300"), ("SP-690", "13.1.300"), ("What does lot coverage mean?", "3.2 Lot Coverage"),
    ("density of a walk-up in RM2", "5.2.5.1"), ("5.3.6.1", "5.3.6.1")])
def test_search(query, section):
    assert B.search(query, 1)[0]["section"] == section


def test_exceptions_do_not_crowd_out_the_general_rule():
    assert not [s for s in B.search("parking for townhouses in RM2") if s["section"].startswith("13.")][:1]


NODE = """
const S=require(process.argv[1]),fs=require('fs'),m=S.parse(JSON.parse(fs.readFileSync(process.argv[2],'utf8'))),r={};
for(const n of m.names){const p=S.along(m,n,30,40);r[n]=p&&{on:S.onLot(m,p,30,40).length,front:S.toLot(p)(p.o),back:S.toLot(p)(S.nearest(m,[p.o[0]-p.dir[0],p.o[1]-p.dir[1]]).o)}}
const bad=[{},{type:'FeatureCollection',features:[{properties:{},geometry:{type:'Point',coordinates:[604000,4915000]}}]}].map(x=>{try{S.parse(x)}catch(e){return e.message}});
const c=[-79.69,44.39],sq=(x,y,s,p)=>({type:'Feature',properties:p,geometry:{type:'Polygon',coordinates:[[[x,y],[x+s,y],[x+s,y+s],[x,y+s],[x,y]].map(q=>[c[0]+q[0]/1e5,c[1]+q[1]/1e5])]}});
const own=S.parse({type:'FeatureCollection',features:[sq(0,0,20,{BLDG_HEIGHT:"12.5"}),sq(40,0,20,{'building:levels':'4',building:'yes'}),sq(80,0,20,{height:"30'",building:'yes'}),sq(0,40,20,{landuse:'retail'}),sq(0,90,20,{building:'yes'})]});
console.log(JSON.stringify({n:m.buildings.length,guessed:m.guessed,credit:m.credit,r,bad,own:own.buildings.map(b=>+b.h.toFixed(2)).sort((a,b)=>a-b)}));
"""


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node.js")
def test_surroundings():
    path = DATA_DIR / "barrie" / "surroundings.json"
    out = json.loads(subprocess.run(["node", "-e", NODE, str(DATA_DIR.parent / "static" / "surroundings.js"), str(path)],
                                    capture_output=True, text=True, check=True).stdout)
    raw = [f["properties"] for f in json.loads(path.read_text(encoding="utf-8"))["features"] if "building" in f["properties"]]
    assert out["n"] == len(raw) and out["guessed"] == sum("height" not in p and "building:levels" not in p for p in raw)
    assert "OpenStreetMap" in out["credit"]  # the licence requires it
    assert B.meta["surroundings_street"] in out["r"]
    for name, p in out["r"].items():
        assert p and p["on"] <= 3, name
        # Pointing just behind the front line puts the lot back on the same side of the street.
        assert p["back"][1] == pytest.approx(0, abs=0.5), name
    assert "GeoJSON" in out["bad"][0] and "longitude" in out["bad"][1]
    assert out["own"] == [6, 9.14, 12, 12.5]  # none on file, 30 feet, 4 storeys, 12.5 m
