"""Loads bylaw datasets from data/<municipality>/ and searches them.

meta.json   name, status (fictional | unverified | verified), source, consolidation date
bylaw.json  [{"section": "4.2", "title": "...", "text": "...", "page": 12}]
zones.json  [{"code": "R1", "name": "...", "permitted_uses": [...],
              "standards": {"max_height_m": {"value": 9, "section": "4.2"}}}]
"""
from __future__ import annotations

import json
import math
import re
from collections import Counter
from pathlib import Path

from .engine import STANDARDS

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
STATUSES = {"fictional", "unverified", "verified"}
FRACTIONS = {"max_lot_coverage", "min_landscaped"}

STOP = set("a an and are at be by can do does for from how i in is it many much my of on or per the this to what when which with you".split())
# Everyday words mapped to the words bylaws use.
SYNONYMS = {
    "tall": ["height"], "high": ["height"], "floors": ["storey"], "stories": ["storey"], "story": ["storey"],
    "far": ["floor", "space", "index"], "fsi": ["floor", "space", "index"], "fourplex": ["multiple", "dwelling"],
    "triplex": ["multiple", "dwelling"], "duplex": ["dwelling"], "condo": ["apartment"], "townhome": ["townhouse"],
    "basement": ["additional", "unit"], "suite": ["additional", "unit"], "granny": ["additional", "unit"],
    "coach": ["additional", "unit"], "car": ["parking"], "cars": ["parking"], "yard": ["setback"], "setback": ["yard"],
    "green": ["landscaped"], "units": ["density", "dwelling"],
}


def _stem(w: str) -> str:
    if len(w) > 4 and w.endswith("ies"):
        return w[:-3] + "y"
    return w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w


def tokens(text: str, expand: bool = False) -> list[str]:
    out = []
    for w in re.findall(r"[a-z0-9]+(?:\.[0-9]+)*", text.lower()):
        if w in STOP:
            continue
        out.append(_stem(w))
        if expand:
            out += [_stem(x) for x in SYNONYMS.get(w, [])]
    return out


class DatasetError(ValueError):
    pass


class Bylaw:
    def __init__(self, slug: str, meta: dict, sections: list[dict], zones: list[dict]):
        self.slug, self.meta, self.sections = slug, meta, sections
        self.by_section = {s["section"]: s for s in sections}
        self.zones = {z["code"].upper(): z for z in zones}
        self._validate(zones)
        self._docs = [Counter(tokens(f'{s["title"]} {s["title"]} {s["text"]}')) for s in sections]
        self._len = [sum(d.values()) for d in self._docs]
        self._avg = sum(self._len) / max(1, len(self._len))
        self._df = Counter(t for d in self._docs for t in d)

    def _validate(self, zones):
        problems = []
        if self.meta.get("status") not in STATUSES:
            problems.append(f"meta.json status must be one of {sorted(STATUSES)}")
        if len(self.by_section) != len(self.sections):
            problems.append("bylaw.json has duplicate section numbers")
        if len(self.zones) != len(zones):
            problems.append("zones.json has duplicate zone codes")
        for z in zones:
            for key, rule in z["standards"].items():
                where = f'{z["code"]}.{key}'
                if key not in STANDARDS:
                    problems.append(f"{where}: unknown standard")
                    continue
                v = rule.get("value")
                if not isinstance(v, (int, float)) or isinstance(v, bool) or v < 0:
                    problems.append(f"{where}: value must be a non-negative number")
                elif key in FRACTIONS and v > 1:
                    problems.append(f"{where}: write percentages as fractions (0.35, not 35)")
                elif key == "min_lot_area_per_unit_m2" and v == 0:
                    problems.append(f"{where}: must be above zero")
                if rule.get("section") not in self.by_section:
                    problems.append(f'{where}: cites section {rule.get("section")!r}, which is not in bylaw.json')
        if problems:
            raise DatasetError(f"{self.slug}: " + "; ".join(problems))

    def zone(self, code: str) -> dict:
        z = self.zones.get(code.strip().upper())
        if not z:
            raise KeyError(f"No zone {code!r}. Known zones: {', '.join(self.zones) or 'none'}")
        return z

    def search(self, query: str, k: int = 5) -> list[dict]:
        """BM25 keyword search. Exact section numbers and zone codes match directly."""
        n, scores = len(self.sections), []
        q = set(tokens(query, expand=True))
        for i, doc in enumerate(self._docs):
            score = 0.0
            for t in q:
                if f := doc.get(t):
                    idf = math.log(1 + (n - self._df[t] + 0.5) / (self._df[t] + 0.5))
                    score += idf * f * 2.2 / (f + 1.2 * (0.25 + 0.75 * self._len[i] / self._avg))
            if self.sections[i]["section"].lower() in q:
                score += 10
            if score:
                scores.append((score, i))
        scores.sort(key=lambda s: (-s[0], s[1]))
        return [self.sections[i] for _, i in scores[:k]]


def load(slug: str, data_dir: Path = DATA_DIR) -> Bylaw:
    if not re.fullmatch(r"[a-z0-9-]+", slug):
        raise KeyError(f"No dataset {slug!r}")
    folder = data_dir / slug
    if not (folder / "meta.json").is_file():
        raise KeyError(f"No dataset {slug!r}")

    def read(name):
        return json.loads((folder / name).read_text(encoding="utf-8"))

    return Bylaw(slug, read("meta.json"), read("bylaw.json"), read("zones.json"))


def load_all(data_dir: Path = DATA_DIR) -> dict[str, Bylaw]:
    return {p.parent.name: load(p.parent.name, data_dir) for p in sorted(data_dir.glob("*/meta.json"))}
