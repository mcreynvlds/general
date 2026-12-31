import pytest

from app.engine import Assumptions, Proposal, Site, check_proposal, compare_zones, feasibility, with_change


def zone(**std):
    return {"code": "T", "name": "Test", "permitted_uses": [],
            "standards": {k: {"value": v, "section": "1.1"} for k, v in std.items()}}


def cap(result, rule):
    return next(c["max_units"] for c in result["limits"] if c["rule"] == rule)


def test_density_rounds_down():
    r = feasibility(zone(max_density_uph=60), Site(1200))  # 7.2 units
    assert r["max_units"] == 7 and r["binding"] == ["Density"]


def test_exact_density_is_not_lost_to_float_error():
    assert feasibility(zone(max_density_uph=70), Site(1000))["max_units"] == 7


def test_lowest_limit_binds():
    r = feasibility(zone(max_density_uph=100, max_units_per_lot=3), Site(1000))
    assert r["max_units"] == 3 and r["binding"] == ["Units per lot"]
    assert [c["max_units"] for c in r["limits"]] == [3, 10]


def test_envelope_uses_the_tighter_of_coverage_and_setbacks():
    a = Assumptions(avg_unit_m2=100, efficiency=1)
    std = dict(max_height_m=9, max_lot_coverage=0.5, front_setback_m=10, rear_setback_m=10, side_setback_m=5)
    # 20 x 50 lot: coverage 500 m²; setbacks 10 x 30 = 300 m²; 3 storeys -> 9 units
    assert cap(feasibility(zone(**std), Site(1000, 20), a), "Building envelope") == 9
    # Without frontage the setbacks cannot be applied, and the result says so.
    r = feasibility(zone(**std), Site(1000), a)
    assert cap(r, "Building envelope") == 15
    assert any("Setbacks" in m for m in r["not_evaluated"])


def test_setbacks_wider_than_lot_give_zero():
    std = dict(max_height_m=9, front_setback_m=5, rear_setback_m=5, side_setback_m=6)
    assert feasibility(zone(**std), Site(300, 10))["max_units"] == 0


def test_surface_parking_counts_whole_spaces():
    a = Assumptions(avg_unit_m2=100, efficiency=1, parking_m2_per_space=30)
    z = zone(max_storeys=2, parking_per_unit=1.5, max_lot_coverage=1)
    # 3 units: 150 m² building + 5 spaces (4.5 rounded up) x 30 = 300 m²
    assert cap(feasibility(z, Site(300), a), "Surface parking fit") == 3
    assert cap(feasibility(z, Site(299), a), "Surface parking fit") == 2
    off = feasibility(z, Site(300), Assumptions(surface_parking=False))
    assert "Surface parking fit" not in [c["rule"] for c in off["limits"]]


def test_no_limits_means_unknown_not_unlimited():
    r = feasibility(zone(), Site(1000))
    assert r["max_units"] is None and r["not_evaluated"]


def test_undersized_lot_is_flagged():
    r = feasibility(zone(max_units_per_lot=3, min_lot_area_m2=500, min_frontage_m=12), Site(400, 15))
    assert r["lot_conforms"] is False
    assert [c["status"] for c in r["lot_conformity"]] == ["fail", "pass"]


@pytest.mark.parametrize("bad", [0, -5, float("nan"), float("inf")])
def test_bad_site_rejected(bad):
    with pytest.raises(ValueError):
        Site(bad)


def test_proposal_reports_shortfall():
    z = zone(max_density_uph=60, max_height_m=12, parking_per_unit=1.25)
    r = check_proposal(z, Site(1000), Proposal(units=7, height_m=12, parking_spaces=8))
    by = {c["rule"]: c for c in r["checks"]}
    assert r["result"] == "does not comply" and set(r["failed"]) == {"Density", "Parking spaces"}
    assert by["Density"]["shortfall"] == 10 and by["Parking spaces"]["shortfall"] == 1
    assert by["Height"]["status"] == "pass"  # exactly at the limit is allowed


def test_missing_inputs_never_pass():
    r = check_proposal(zone(max_height_m=12), Site(1000), Proposal())
    assert r["result"] == "incomplete" and r["not_provided"] == ["Height"]
    assert check_proposal(zone(), Site(1000), Proposal())["result"] == "incomplete"


def test_feasible_count_passes_the_checker():
    z = zone(max_density_uph=53)
    n = feasibility(z, Site(2345))["max_units"]
    assert check_proposal(z, Site(2345), Proposal(units=n))["failed"] == []
    assert check_proposal(z, Site(2345), Proposal(units=n + 1))["failed"] == ["Density"]


def test_compare_puts_unknown_last():
    rows = compare_zones([zone(), zone(max_units_per_lot=2), zone(max_units_per_lot=5)], Site(500))
    assert [r["max_units"] for r in rows] == [5, 2, None]


def test_with_change_does_not_touch_the_original():
    z = zone(max_density_uph=53)
    assert with_change(z, "max_density_uph", 70)["standards"]["max_density_uph"]["value"] == 70
    assert z["standards"]["max_density_uph"]["value"] == 53
    with pytest.raises(ValueError):
        with_change(z, "max_fsi", 2)
