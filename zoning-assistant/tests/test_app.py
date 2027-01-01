import json
import re
from pathlib import Path

import anthropic
import httpx2
import pytest
from fastapi.testclient import TestClient

from app import assistant, server
from app.ingest import split_sections
from app.store import Bylaw, DatasetError, load, load_all

FIXTURES = Path(__file__).parent / "data"
# A made-up town with a small bylaw. Kept for tests only: its sums are easy to check by hand.
B = load("sampleton", FIXTURES)
server.BYLAWS["sampleton"] = B
web = TestClient(server.app)
URL = "/api/sampleton"


# --- data -------------------------------------------------------------------

def test_all_datasets_load():
    assert list(load_all()) == ["barrie"]


def test_sampleton_numbers_match_the_bylaw_text():
    for z in B.zones.values():
        for key, rule in z["standards"].items():
            v = rule["value"]
            shown = f"{v:.0%}" if key in ("max_lot_coverage", "min_landscaped") else f"{v:g}"
            assert shown in B.by_section[rule["section"]]["text"], (z["code"], key)


@pytest.mark.parametrize("std", [
    {"max_height_m": {"value": 9, "section": "99.9"}},
    {"max_lot_coverage": {"value": 35, "section": "1.1"}},
    {"max_hieght": {"value": 9, "section": "1.1"}},
    {"max_height_m": {"value": "9 m", "section": "1.1"}},
])
def test_bad_datasets_rejected(std):
    with pytest.raises(DatasetError):
        Bylaw("x", {"status": "unverified"}, [{"section": "1.1", "title": "", "text": ""}],
              [{"code": "A", "name": "", "standards": std}])


@pytest.mark.parametrize("q,section", [
    ("how tall can I build in R2", "5.2"), ("can I add a basement suite", "3.3"),
    ("bike storage bicycles", "8.3"), ("8.2", "8.2"), ("corner lot side street", "3.5"),
])
def test_search_finds_the_right_section(q, section):
    assert B.search(q)[0]["section"] == section


def test_split_sections_skips_contents_and_merges_repeats():
    pages = ["5.3.1 Lot Coverage ........ 12\n5.3.2 Height      14",
             "5.3.1 Lot Coverage\nThe maximum is 45 percent.\n5.3.2 Height\nTen metres.", "5.3.2 Height\nExcept on corner lots."]
    s = split_sections(pages)
    assert [(x["section"], x["page"]) for x in s] == [("5.3.1", 2), ("5.3.2", 2)]
    assert "45 percent" in s[0]["text"] and "corner lots" in s[1]["text"]


# --- api --------------------------------------------------------------------

def test_page_and_bylaws():
    page = web.get("/").text
    assert re.search(r"<h1 class=\"id\"><svg [^>]*aria-label=\"Homebase\"", page)  # the logo
    small = re.search(r"@media(.+)\{body\{overflow:auto\}#stage", page)[1]  # too small for the app: the page and the script agree when
    assert f'cramped=matchMedia("{small}")' in web.get("/app.js").text
    reader = web.get("/library.js").text  # loads the PDF scripts only when a file is added
    for name in server.SCRIPTS:
        assert (name.rpartition("/")[2] in reader if "/pdf." in name else f'src="{name}"' in page) and web.get(f"/{name}").status_code == 200, name
    assert web.get("/server.js").status_code == 404
    assert web.get("/api/bylaws").json()[0]["status"]


def test_unknown_names_are_404():
    assert web.get("/api/nowhere/search?q=x").status_code == 404
    assert web.post(f"{URL}/feasibility", json={"zone": "ZZ", "site": {"lot_area_m2": 1}}).status_code == 404


def test_invalid_site_is_422():
    assert web.post(f"{URL}/feasibility", json={"zone": "R2", "site": {"lot_area_m2": -1}}).status_code == 422


def test_portfolio_reports_bad_rows():
    text = "id,zone,lot_area_m2,existing_units\nA,R2,1200,2\nB,XX,500,\nC,R2,abc,\nD,R2,,\nE,R2,1200,"
    r = web.post(f"{URL}/portfolio", json={"csv": text}).json()
    assert [x["id"] for x in r["rows"]] == ["A", "E"]
    assert [x["line"] for x in r["errors"]] == [3, 4, 5]
    assert r["total_max_units"] == 14 and r["total_additional"] == 5
    assert r["lots_without_existing_units"] == 1


def test_policy_change_counts_only_units_other_rules_allow():
    text = "id,zone,lot_area_m2\nA,R2,2000\nB,R1,400"
    def run(v):
        policy = {"zone": "R2", "standard": "max_density_uph", "value": v}
        return web.post(f"{URL}/portfolio", json={"csv": text, "policy": policy}).json()
    assert run(80)["policy"] == {"total_after": 19, "change": 4, "lots_affected": 1, "lots_unmoved_in_zone": 0}
    capped = run(10_000)
    assert capped["rows"][0]["binding_after"] == ["Surface parking fit"]
    assert capped["policy"]["change"] < 50


def test_portfolio_missing_column():
    assert web.post(f"{URL}/portfolio", json={"csv": "id,zone\nA,R1"}).status_code == 422


# --- assistant: the real SDK tool loop against a scripted API -----------------

def scripted(*turns):
    sent = []

    def handler(request):
        sent.append(json.loads(request.content))
        content, stop = turns[len(sent) - 1]
        return httpx2.Response(200, json={
            "id": f"msg_{len(sent)}", "type": "message", "role": "assistant", "model": "claude-opus-5-6",
            "content": content, "stop_reason": stop, "stop_sequence": None,
            "usage": {"input_tokens": 1, "output_tokens": 1}})

    http = anthropic.DefaultHttpxClient(transport=httpx2.MockTransport(handler))
    return anthropic.Anthropic(api_key="test", http_client=http, max_retries=0), sent


def call(name, **args):
    return [{"type": "tool_use", "id": "toolu_1", "name": name, "input": args}], "tool_use"


def say(text, stop="end_turn"):
    return [{"type": "text", "text": text}], stop


def test_ask_runs_the_engine_and_checks_citations():
    client, sent = scripted(call("calculate_feasibility", zone="R2", lot_area_m2=1200, frontage_m=30),
                            say("Up to 7 units [s. 5.2]. See also [ss. 8.1, 12.4]."))
    r = assistant.ask(B, "How many units?", client=client)
    result = json.loads(sent[1]["messages"][-1]["content"][0]["content"]
                        if isinstance(sent[1]["messages"][-1]["content"][0]["content"], str)
                        else sent[1]["messages"][-1]["content"][0]["content"][0]["text"])
    assert result["max_units"] == 7
    assert [s["section"] for s in r["sources"]] == ["5.2", "8.1"]
    assert r["unverified_citations"] == ["12.4"]


def test_notes_from_the_page_go_with_the_question():
    client, sent = scripted(say("See [f1 2.1]."))
    r = assistant.ask(B, "Can I cut the oak?", client=client, context="[f1 2.1] Site report: keep the oak.")
    assert "keep the oak" in json.dumps(sent[0]["messages"][-1]) and r["unverified_citations"] == []


def test_ask_flags_a_real_section_that_was_never_looked_up():
    client, _ = scripted(say("Heights are capped [s. 5.2]."))
    r = assistant.ask(B, "Height?", client=client)
    assert r["sources"] == [] and r["unverified_citations"] == ["5.2"]


def test_tool_errors_go_back_to_the_model():
    client, sent = scripted(call("get_zone", code="R9"), say("There is no R9 zone."))
    assert assistant.ask(B, "R9?", client=client)["answer"] == "There is no R9 zone."
    assert "Known zones" in json.dumps(sent[1]["messages"][-1])


@pytest.mark.parametrize("stop", ["refusal", "max_tokens"])
def test_unfinished_answers_are_not_shown(stop):
    client, _ = scripted(say("Partial", stop))
    with pytest.raises(assistant.AssistantUnavailable):
        assistant.ask(B, "Anything?", client=client)


def test_ask_falls_back_to_search(monkeypatch):
    def down(*a, **k):
        raise assistant.AssistantUnavailable("No credentials.")
    monkeypatch.setattr(assistant, "ask", down)
    r = web.post(f"{URL}/ask", json={"question": "how tall can I build in R2"}).json()
    assert r["mode"] == "search" and r["sources"][0]["section"] == "5.2"
