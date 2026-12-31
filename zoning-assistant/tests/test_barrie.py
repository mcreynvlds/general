"""The transcribed Barrie numbers, held against the bylaw text and against sums done by hand."""
import json
import re
import shutil
import subprocess

import pytest

from app.engine import STANDARDS, Assumptions, Site, amend, best, feasibility
from app.store import DATA_DIR, load

B = load("barrie")
WORDS = {3: "three", 4: "four", 6: "six"}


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
    # 33 m / 6 m per home = 5.5; 1,000 m² / 200 m² = 5. On the ground, six homes need 1,023 m²:
    # building 176, nine spaces 270, landscaping 350 and six back yards of 7 m x 5.42 m = 228.
    r = units("RM2 street", 1000, 33)
    assert (r["max_units"], set(r["binding"])) == (5, {"Lot area per unit", "Frontage per unit", "Surface parking fit"})
    # 22 m / 5.5 m per home
    assert units("RM3 back-to-back", 900, 22, surface_parking=False)["max_units"] == 4


def limit(code, rule, site, **assume):
    return next(c for c in feasibility(B.zone(code), site, Assumptions(**assume))["limits"] if c["rule"] == rule)


def test_upper_floors_step_back_in_mixed_use():
    # 30 x 40 m, homes on every side: 24 m wide, 32 m deep. Eight storeys, the first 4.5 m high.
    # Front plane starts at 80% of 20 m = 16 m, rear at 7.5 m, in steps of 3 m or more. Depths by floor:
    # 32, 32, 29, 26, 20, 14, 8, 2 = 163 m. Less half the ground floor for shops: 163 x 24 - 384 = 3,528 m².
    c = limit("MU1", "Building envelope", Site(1200, 30))
    assert c["max_units"] == 3528 * 0.85 // 75 == 39
    assert {"5.4.3.1", "5.4.4.0"} <= set(c["sections"])
    # A 40 m street lifts the front plane to 32 m, above the roof: only the rear steps back.
    # 32, 32, 29, 26, 23, 20, 17, 14 = 193 m
    assert limit("MU1", "Building envelope", Site(1200, 30, street_width_m=40))["max_units"] == int((193 * 24 - 384) * 0.85 / 75)
    # Shops at the side and rear instead of homes: no 3 m strip at the sides.
    assert limit("MU1", "Building envelope", Site(1200, 30, homes_left=False, homes_right=False))["max_units"] == int((163 * 30 - 480) * 0.85 / 75)


def test_downtown_street_wall_and_shops():
    # C1-1, 30 x 40 m, no homes beside: 24 m x 37 m to 10 m high (3 storeys), then 24 x 32 to 30 m (7 more).
    # Shops cover half the lot, 600 m².
    alone = dict(homes_left=False, homes_right=False, homes_rear=False)
    c = limit("C1-1", "Building envelope", Site(1200, 30, **alone))
    assert c["max_units"] == int((24 * 37 * 3 + 24 * 32 * 7 - 600) * 0.85 / 75)
    # Beside homes the yards are 6, 6 and 7 m, which leaves 594 m²: less than the shops need.
    c = limit("C1-1", "Building envelope", Site(1200, 30))
    assert c["max_units"] == 0 and "594" in c["working"]


def test_half_the_frontage_is_kept_back_from_the_street():
    # NMU: at most half of a 30 m frontage may be built within 5 m of the street. The front yard is 3 m,
    # so 2 m of depth is lost across the 12.6 m of building width beyond 15 m.
    c = limit("NMU low", "Building envelope", Site(1200, 30))
    assert c["max_units"] == int(((30 - 2.4) * (40 - 4.2) - 12.6 * 2) * 4 * 0.85 / 75)


def test_space_on_the_ground():
    # RM2 walk-up, 6 homes: building 132 m², 9 spaces 270 m². Landscaping is the larger of 35% = 420 m² and
    # front yard 105 + strips 90 + 2 x 27 + amenity 72 = 321. Road 6.4 x (7 + 132 / 21.8) = 84 m².
    c = limit("RM2 walk-up", "Surface parking fit", Site(1200, 30))
    assert c["max_units"] > 6
    assert {"5.2.5.2", "5.3.6.1", "5.3.7.1"} <= set(c["sections"]) and "5.3.3.2" not in c["sections"]
    assert "5.3.3.2" in limit("RM2 walk-up", "Surface parking fit", Site(1200, 30), back_doors=True)["sections"]
    assert "5.3.3.2" in limit("RM2 block", "Surface parking fit", Site(1200, 30))["sections"]


@pytest.mark.parametrize("code", [z["code"] for z in B.zones.values()])
def test_stricter_surroundings_never_add_homes(code):
    for area, width in ((495, 15), (1200, 30), (2700, 45), (6000, 60)):
        for surface in (True, False):
            def count(site=None, **assume):
                return feasibility(B.zone(code), Site(area, width, **(site or {})), Assumptions(surface_parking=surface, **assume))["max_units"]
            open_ = dict(homes_left=False, homes_right=False, homes_rear=False)
            assert count() <= count(open_)
            assert count(dict(street_width_m=12)) <= count() <= count(dict(street_width_m=36))
            assert count(back_doors=True) <= count(back_doors=False)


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
const S=require(process.argv[1]),fs=require('fs'),J=n=>JSON.parse(fs.readFileSync(process.argv[2]+'/'+n+'.json','utf8')),city=J('index'),start=JSON.parse(process.argv[3]),r={};
const m=S.join(city,S.around(city,[0,0]).map(n=>[n,J(n)]),[0,0]),book=J('addresses').streets,first=t=>{const a=S.find(book,t)[0];return a&&a.exact?a.label:null};
const lot=S.nearest(m,start.at,start.street);
for(const n of m.names){const p=S.along(m,n,30,40);if(p)r[n]={on:S.onLot(m,p,30,40).length,front:S.toLot(p)(p.o),back:S.toLot(p)(S.nearest(m,[p.o[0]-p.dir[0],p.o[1]-p.dir[1]]).o)}}
const bad=[{},{type:'FeatureCollection',features:[{properties:{},geometry:{type:'Point',coordinates:[604000,4915000]}}]}].map(x=>{try{S.parse(x)}catch(e){return e.message}});
const c=[-79.69,44.39],sq=(x,y,s,p)=>({type:'Feature',properties:p,geometry:{type:'Polygon',coordinates:[[[x,y],[x+s,y],[x+s,y+s],[x,y+s],[x,y]].map(q=>[c[0]+q[0]/1e5,c[1]+q[1]/1e5])]}});
const own=S.parse({type:'FeatureCollection',features:[sq(0,0,20,{BLDG_HEIGHT:"12.5"}),sq(40,0,20,{'building:levels':'4',building:'yes'}),sq(80,0,20,{height:"30'",building:'yes'}),sq(0,40,20,{landuse:'retail'}),sq(0,90,20,{building:'yes'})]});
const typed=["70 Collier St","70 collier street, barrie, on L4M 1G8","unit 5, 70 collier","9 layton cres","70 Collier Rd N, Toronto","zzzz"].map(first);
console.log(JSON.stringify({n:m.buildings.length,credit:m.credit,r,bad,typed,near:S.find(book,"71 collier").map(a=>a.exact),start:{street:lot.street,zones:S.zonesAt(m,S.onMap(lot,0,-20)).map(z=>z[0]),on:S.onLot(m,lot,30,40).length},far:S.around(city,[90000,0]).length,own:own.buildings.map(b=>+b.h.toFixed(2)).sort((a,b)=>a-b)}));
"""


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node.js")
def test_surroundings():
    path = DATA_DIR / "barrie" / "map"
    out = json.loads(subprocess.run(["node", "-e", NODE, str(DATA_DIR.parent / "static" / "surroundings.js"), str(path),
                                     json.dumps(B.meta["start"])],
                                    capture_output=True, text=True, check=True).stdout)
    assert out["n"] > 1000 and out["far"] == 0
    assert "OpenStreetMap" in out["credit"]  # the licence requires it
    assert out["start"] == {"street": "Worsley Street", "zones": ["C1-2"], "on": 0}
    assert out["typed"][:4] == ["70 Collier Street"] * 3 + ["9 Layton Crescent"] and out["typed"][5] is None
    assert out["near"] and not any(out["near"])  # 71 Collier isn't on file, so its neighbours are offered instead
    assert "Dunlop Street East" in out["r"]
    for name, p in out["r"].items():
        # Pointing just behind the front line puts the lot back on the same side of the street.
        assert p["back"][1] == pytest.approx(0, abs=0.5), name
    assert "GeoJSON" in out["bad"][0] and "longitude" in out["bad"][1]
    assert out["own"] == [6, 9.14, 12, 12.5]  # none on file, 30 feet, 4 storeys, 12.5 m


LOTS = """
const S=require(process.argv[1]),fs=require('fs'),J=n=>JSON.parse(fs.readFileSync(process.argv[2]+'/'+n+'.json','utf8')),city=J('index'),book=J('addresses').streets;
const near=at=>S.join(city,S.around(city,at).map(n=>[n,J(n)]),at),names=l=>l.names.flatMap(n=>n.numbers.map(x=>x+' '+n.street)).sort();
const a=S.find(book,'96 kingsridge road')[0],m=near(a.at),lot=S.lotOf(m,a.number,a.street),p=S.seat(m,lot),f=S.toLot(p),ring=lot.rings[0].map(f);
const yard=S.yards(ring,{front:4.5,rear:7,left:1.2,right:1.2},lot.w,lot.area/lot.w),[l,r,z]=S.room(yard,8,14),mid=(l+r)/2,on=(x0,z0,x1,z1)=>{const u=S.under(m,p,[x0,z0,x1,z1]);return{lots:u.lots.filter(q=>q.area>1).flatMap(q=>names(q.lot)).sort(),sum:u.lots.reduce((s,q)=>s+q.area,0)+u.off,off:u.off}};
console.log(JSON.stringify({w:lot.w,area:lot.area,listed:[a.w,a.area],names:names(lot),zones:lot.zones.map(z=>z[0]),drawn:Math.abs(S.area(lot.rings[0])),yard:Math.abs(S.area(yard)),inside:[[l,z-14],[l+8,z-14],[l+8,z],[l,z]].every(([x,y])=>S.inside(ring,x,y)),
 home:on(mid-4,z-14,mid+4,z),wide:on(-24,-16,24,-6),street:on(-4,p.curb+1,4,p.curb+5),at:names(S.lotAt(m,S.onMap(p,0,-15),5)),big:(b=>S.lotOf(near(b.at),b.number,b.street).area)(S.find(book,'400 bayfield street')[0])}));
"""


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node.js")
def test_a_building_knows_which_lots_it_stands_on():
    out = json.loads(subprocess.run(["node", "-e", LOTS, str(DATA_DIR.parent / "static" / "surroundings.js"), str(DATA_DIR / "barrie" / "map")],
                                    capture_output=True, text=True, check=True).stdout)
    me, beside = "96 Kingsridge Road", {"94 Kingsridge Road", "98 Kingsridge Road"}
    assert out["names"] == out["at"] == [me] and out["zones"] == ["R2"]
    assert [out["w"], out["area"]] == out["listed"] == [16, 641]  # the address list and the map give one size
    assert out["drawn"] == pytest.approx(641, rel=0.01)
    assert out["yard"] < out["drawn"] * 0.75 and out["inside"]  # setbacks come off the real outline
    assert out["home"]["lots"] == [me] and out["home"]["off"] < 1
    assert {me, *beside} <= set(out["wide"]["lots"])  # 48 m across covers the neighbours too
    assert out["wide"]["sum"] == pytest.approx(480, rel=0.01)  # each square metre is counted once
    assert out["street"]["lots"] == [] and out["street"]["off"] == pytest.approx(32, rel=0.01)
    assert out["big"] > 70_000  # a large property is counted whole
    # What the page says the most is for that lot, and what it is limited by.
    r2 = feasibility(B.zones["R2"], Site(lot_area_m2=641, frontage_m=16, depth_m=641 / 16))
    assert r2["max_units"] == 4 and r2["binding"] == ["Units per lot"]


def test_city_map_files_agree():
    folder = DATA_DIR / "barrie" / "map"
    read = lambda n: json.loads((folder / f"{n}.json").read_text(encoding="utf-8"))
    city, book = read("index"), read("addresses")
    assert "Open Government Licence" in city["zoning"]["credit"]  # the City's licence asks for it
    assert {p.stem for p in folder.glob("*.json")} == {*city["tiles"], "index", "addresses"}
    zones, places = book["zones"], [a for s in book["streets"].values() for a in s]
    assert len(places) > 50_000 and sum(bool(a[3]) for a in places) / len(places) > 0.99
    assert all(0 <= z < len(zones) for a in places for z in a[3])
    # City Hall and a house: the zone comes with the address, so it needs neither the map nor the model.
    zone = lambda street, n: [zones[z][0] for a in book["streets"][street] if a[0] == n for z in a[3]]
    assert zone("Collier Street", "70") == ["C1-2"] and zone("Edgehill Drive", "206") == ["R2"]
    # A property is in every tile it touches, with one number, one size and the same addresses and zones as the list.
    lots, filed = {}, {}
    for n in city["tiles"]:
        t = read(n)
        for l in t["lots"]:
            facts = l[4:6], [t["zones"][z] for z in l[6]], {(t["names"][s], x) for s, *numbers in l[7] for x in numbers}
            assert lots.setdefault(l[0], facts) == facts and l[4] > 0 and l[5] > 0 and len(l[8]) >= 6
            filed.update(dict.fromkeys(facts[2], facts))
    assert len(lots) > 50_000
    listed = {(s, a[0]): a for s, rows in book["streets"].items() for a in rows}
    assert set(filed) <= set(listed) and len(filed) / len(listed) > 0.995  # the rest are highway ramps and land past the map
    assert all(listed[k][4:6] == size and all(zones[z] in zoned for z in listed[k][3]) for k, (size, zoned, _) in filed.items())
    # Most addresses are in a zone the calculator covers.
    known = {z["code"] for z in B.zones.values()} | {z["base"] for z in B.zones.values()}
    assert sum(any(zones[z][0].removesuffix("-WS") in known for z in a[3]) for a in places) / len(places) > 0.85


ANSWERS = """
const A=require(process.argv[1]+'/answers.js'),Z=require(process.argv[1]+'/engine.js'),L=require(process.argv[1]+'/library.js'),fs=require('fs');
const {B,asks}=JSON.parse(fs.readFileSync(0,'utf8'));
const ctx={Z,B,zone:B.zones.find(z=>z.code==='R3'),site:{frontage_m:15,depth_m:40,lot_area_m2:600,homes_left:true,homes_right:true,homes_rear:true,street_width_m:20},assume:{avg_unit_m2:75,surface_parking:true,back_doors:null}};
const page=['1 Scope','','2.1 Trees','','Every oak tree must keep a fence 3 m from its trunk.','','2.2 Soil','','The soil is sandy.'];
const file={key:'f1',name:'Site report.pdf',sections:L.sections([page])};
const c3=[['C3','Shopping Centre Commercial',[14],[],'']];
console.log(JSON.stringify({evals:asks.map(q=>A.reply(q,ctx).text),
 file:A.reply('What does my report say about the oak tree?',{...ctx,docs:[file]}).text,
 off:A.reply('What zone is this?',{...ctx,zone:null,here:c3,label:'400 Bayfield Street'}).text,
 none:A.reply('purple elephants',ctx).found,
 lot:A.reply('How many homes fit on 600 m2 in R3?',ctx).text,
 split:L.numbered([['5.1 Uses','','Homes are permitted.','','5.2 Height','','The maximum is 10 m.'],['Except on corner lots.','','5.3 Parking','','Two spaces.']]).map(s=>[s.section,s.title,s.text,s.page,s.to||0])}));
"""


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node.js")
def test_answers_without_ai():
    from app.server import page_data
    evals = json.loads((DATA_DIR.parent / "evals" / "barrie.json").read_text(encoding="utf-8"))
    page = next(b for b in page_data() if b["slug"] == "barrie")
    out = json.loads(subprocess.run(["node", "-e", ANSWERS, str(DATA_DIR.parent / "static")], input=json.dumps({"B": page, "asks": [e["q"] for e in evals]}),
                                    capture_output=True, text=True, check=True).stdout)
    # The questions used to judge the AI answers: the right section, with the fact in the text.
    right = [e["q"] for e, text in zip(evals, out["evals"]) if f'[s. {e["section"]}' in text and all(re.search(x, text, re.I) for x in e["expect"])]
    assert len(right) >= 23, sorted({e["q"] for e in evals} - set(right))
    # Every section an answer cites exists.
    for text in out["evals"]:
        assert all(s in B.by_section for s in re.findall(r"\[s\. ([^\]]+)\]", text)), text
    assert "fence 3 m" in out["file"] and "[f1 " in out["file"]
    assert "400 Bayfield Street is zoned C3" in out["off"] and "Special provision 14" in out["off"]
    assert out["none"] is False and "R3: up to 4 homes" in out["lot"]
    assert out["split"] == [["5.1", "Uses", "Homes are permitted.", 1, 0], ["5.2", "Height", "The maximum is 10 m.\nExcept on corner lots.", 1, 2], ["5.3", "Parking", "Two spaces.", 2, 0]]
