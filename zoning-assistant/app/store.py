"""Loads bylaw datasets from data/<municipality>/ and searches them.

meta.json   name, status (fictional | unverified | verified), source, consolidation date;
            optional: exceptions (prefix of the site-specific sections, "13."), default_zone,
            sample_zones, not_loaded (what the zone numbers leave out)
bylaw.json  [{"section": "4.2", "title": "...", "text": "...", "page": 12}]
zones.json  [{"code": "R1", "name": "...", "permitted_uses": [...],
              "standards": {"max_height_m": {"value": 9, "section": "4.2"}}}]

Many bylaws set different limits for each building type in a zone. Such a zone has
"forms": [{"code": "RM2 walk-up", "form": "Walk-up apartment", "standards": {...}}].
Each form becomes a zone of its own here, taking the shared standards and replacing
the ones it lists (null removes one). "base" keeps the code shown on the zoning map.
"""
from __future__ import annotations

import json
import math
import re
from collections import Counter
from pathlib import Path

from .engine import AMENITY, FRACTIONS, LAYOUT, PER_UNIT, STANDARDS

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
BACK_DOORS = (None, "every home", "ground floor")  # which homes in a building type usually have one
STATUSES = {"fictional", "unverified", "verified"}

STOP = set("""
    a an and are at be by can do does for from how i in is it many much my of on or per the this to what when which
    with you me we our there any get have has had must should would could will need want add put build built allowed
    permitted allow long big close count rule rules apply applies special one if so
""".split())
# Everyday words mapped to the words bylaws use. They count for less than the words actually typed.
SYNONYMS = {
    "tall": ["height"], "taller": ["height"], "high": ["height"], "higher": ["height"], "floors": ["storey"],
    "stories": ["storey"], "story": ["storey"], "far": ["floor", "space", "index"],
    "fsi": ["floor", "space", "index"], "fourplex": ["multiple", "dwelling"], "triplex": ["multiple", "dwelling"],
    "duplex": ["dwelling"], "condo": ["apartment"], "townhome": ["townhouse"], "house": ["dwelling", "residential"],
    "houses": ["dwelling", "residential"], "home": ["dwelling", "residential"], "homes": ["dwelling", "residential"],
    "semi": ["detached", "dwelling"], "units": ["density", "dwelling"], "basement": ["additional", "unit"],
    "suite": ["additional", "unit"], "granny": ["additional", "unit"], "coach": ["additional", "unit"],
    "backyard": ["accessory", "additional"], "garden": ["accessory", "additional"],
    "laneway": ["accessory", "additional"], "shed": ["accessory", "building"], "garage": ["accessory", "building"],
    "shop": ["commercial"], "shops": ["commercial"], "store": ["commercial"], "stores": ["commercial"],
    "downtown": ["central", "area", "commercial"], "car": ["parking"], "cars": ["parking"], "park": ["parking"],
    "yard": ["setback"], "setback": ["yard"], "wide": ["frontage", "width"], "width": ["frontage"],
    "ground": ["level"], "floor": ["storey"], "green": ["landscaped"], "amenity": ["outdoor"], "patio": ["deck"],
    "beside": ["abutting"], "next": ["abutting"],
}
IMPLIED = 0.6
# "1080 Lockhart" or "Essa Road".
ADDRESS = re.compile(r"\b\d+ [a-z]{3,}|\b[a-z]{3,} (?:road|street|drive|avenue|crescent|court|lane|boulevard|parkway|way)\b")
# Questions about what a term means, rather than what a rule allows.
MEANING = re.compile(r"\b(means?|defin\w*|counts? as|includes?|measure[ds]?)\b", re.I)


def _stem(w: str) -> str:
    if len(w) > 4 and w.endswith("ies"):
        return w[:-3] + "y"
    return w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w


def tokens(text: str) -> list[str]:
    return [_stem(w) for w in re.findall(r"[a-z0-9]+(?:\.[0-9]+)*", text.lower()) if w not in STOP]


def query_words(query: str) -> dict[str, float]:
    out: dict[str, float] = {}
    for w in re.findall(r"[a-z0-9]+(?:\.[0-9]+)*", query.lower()):
        if w not in STOP:
            for t, weight in [(w, 1.0), *((x, IMPLIED) for x in SYNONYMS.get(w, []))]:
                out[_stem(t)] = max(out.get(_stem(t), 0), weight)
    return out


class DatasetError(ValueError):
    pass


def expand(zones: list[dict]) -> list[dict]:
    out = []
    for z in zones:
        shared = {k: v for k, v in z.items() if k != "forms"}
        for f in z.get("forms") or [{}]:
            code = f.get("code", z["code"])
            out.append({
                **shared, **f, "base": z["code"], "code": code,
                # "RA1-2" is itself on the zoning map; "RM2 walk-up" is not.
                "label": f'{z["code"]} ({f["form"][0].lower() + f["form"][1:]})' if " " in code else code,
                "standards": {k: v for k, v in {**z["standards"], **f.get("standards", {})}.items() if v is not None},
                "notes": z.get("notes", []) + f.get("notes", []),
                "not_modelled": z.get("not_modelled", []) + f.get("not_modelled", []),
            })
    return out


class Bylaw:
    def __init__(self, slug: str, meta: dict, sections: list[dict], zones: list[dict]):
        self.slug, self.meta, self.sections = slug, meta, sections
        self.by_section = {s["section"]: s for s in sections}
        zones = expand(zones)
        self.zones = {z["code"].upper(): z for z in zones}
        self._validate(zones)
        self._docs = [Counter(tokens(f'{s["section"].lstrip("0123456789.")} {s["title"]} {s["title"]} {s["text"]}')) for s in sections]
        self._len = [sum(d.values()) for d in self._docs]
        self._avg = sum(self._len) / max(1, len(self._len))
        self._df = Counter(t for d in self._docs for t in d)
        self._cited = {}  # section -> names of the zones whose standards come from it
        for z in zones:
            for key, rule in z["standards"].items():
                if key in LAYOUT or key in AMENITY:
                    continue  # details of the site plan, which would crowd out the main limits
                self._cited.setdefault(rule["section"], set()).update((z["base"].lower(), z["code"].lower()))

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
                elif key in PER_UNIT and v == 0:
                    problems.append(f"{where}: must be above zero")
                if rule.get("section") not in self.by_section:
                    problems.append(f'{where}: cites section {rule.get("section")!r}, which is not in bylaw.json')
            if z.get("back_doors") not in BACK_DOORS:
                problems.append(f'{z["code"]}: back_doors must be one of {BACK_DOORS[1:]}')
        if problems:
            raise DatasetError(f"{self.slug}: " + "; ".join(problems))

    def options(self, code: str) -> list[dict]:
        """The zone itself, or every building type when given a zone that has several."""
        key = code.strip().upper()
        found = [self.zones[key]] if key in self.zones else [z for z in self.zones.values() if z["base"].upper() == key]
        if not found:
            raise KeyError(f"No zone {code!r}. Known zones: {', '.join(z['code'] for z in self.zones.values()) or 'none'}")
        return found

    def zone(self, code: str) -> dict:
        found = self.options(code)
        if len(found) > 1:
            raise KeyError(f"{code} has different limits by type. Use one of: "
                           + "; ".join(f"{z['code']} ({z['form']})" for z in found))
        return found[0]

    def search(self, query: str, k: int = 5) -> list[dict]:
        """BM25 keyword search, nudged by what a dataset knows about its own sections."""
        n, scores = len(self.sections), []
        text, words = query.lower(), query_words(query)
        exceptions = self.meta.get("exceptions")
        # Site-specific exceptions crowd out the general rule unless someone asks for one.
        address = ADDRESS.search(text)
        wants_exception = address or re.search(r"\bsp\b", text)
        meaning = MEANING.search(text)
        # Rules a person transcribed for the zone in question matter most, then those for any zone.
        zones = set(re.findall(r"[a-z0-9-]+", text))
        for i, doc in enumerate(self._docs):
            s, score = self.sections[i], 0.0
            for t, weight in words.items():
                if f := doc.get(t):
                    idf = math.log(1 + (n - self._df[t] + 0.5) / (self._df[t] + 0.5))
                    score += weight * idf * f * 2.2 / (f + 1.2 * (0.6 + 0.4 * self._len[i] / self._avg))
            if exceptions and s["section"].startswith(exceptions):
                if not wants_exception:
                    score *= 0.5
                elif address and address[0] in f'{s["title"]} {s["text"][:200]}'.lower():
                    score += 10
            term = s["section"].lower().partition(" ")[2]
            if term:
                score = score + 5 if meaning and term in text else score if meaning else score * 0.6
            if cited := self._cited.get(s["section"]):
                score *= 1.7 if cited & zones else 1.3
            if s["section"].lower() in words:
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
