"""Turn a bylaw PDF into a dataset folder. Needs Poppler (pdftotext).

    python -m app.ingest bylaw.pdf --slug barrie --name "City of Barrie" --source URL --consolidated 2026-07-31

This writes the searchable text and an EMPTY zones.json. Zone numbers are left for a
person to transcribe, because tables extracted from PDFs lose their columns and
footnotes, and a misread column would silently produce a wrong unit count.
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path

from .store import DATA_DIR

HEADING = re.compile(r"^\s{0,22}(\d{1,2}(?:\.\d{1,3}){1,5})\.?\s+(\S.*)$")
CONTENTS = re.compile(r"[.…]{3,}|\s{2,}\d+\s*$|\s\d+-\d+\s*$")  # dot leaders or a trailing page number
ITEM = re.compile(r"^\s*(\(?[a-z]{1,2}\)|\(?[ivx]+\)|\(?\d{1,2}\)|[•·\uf0b7-])\s")
COLUMNS = re.compile(r"\S {3,}\S|^ {34,}\S")  # cells side by side, or one far from the margin
ROW = "   "
DEFINED = re.compile(r"^\s*(shall mean|means)\b", re.I)


def pdf_pages(pdf: Path) -> list[str]:
    out = subprocess.run(["pdftotext", "-layout", str(pdf), "-"], capture_output=True, check=True)
    return out.stdout.decode("utf-8", "replace").rstrip("\f").split("\f")


def _strip_running_lines(pages: list[str]) -> list[list[str]]:
    """Drop page headers and footers: edge lines that recur, or that end in a page number like 5-11."""
    def edges(lines):
        filled = [i for i, line in enumerate(lines) if line.strip()]
        return {*filled[:1], *filled[-1:]}

    def shape(line):
        return re.sub(r"[\d\s-]+", " ", line).strip()

    split = [p.splitlines() for p in pages]
    seen = Counter(shape(lines[i]) for lines in split for i in edges(lines))
    return [[line for i, line in enumerate(lines)
             if not (i in edges(lines) and ((shape(line) and seen[shape(line)] > 3) or re.search(r"\s{3,}\d+-\d+\s*$", line)))]
            for lines in split]


def _is_title(line: str) -> bool:
    words = re.findall(r"[^\W\d_]{4,}", line)
    return not words or sum(w[0].isupper() for w in words) >= 0.6 * len(words)


def tidy(lines: list[str]) -> str:
    """Rejoin wrapped prose. Table rows keep their columns and start with ROW, so the page can tell them apart."""
    flat = [ITEM.sub(lambda m: " " * m.start(1) + m[1] + " ", re.sub(r"^(\s*\S{1,5}) +", r"\1 ", x)) if ITEM.match(x) else x for x in lines]
    table = [bool(COLUMNS.search(x)) for x in flat]
    # A short run of single-cell lines between two rows belongs to the table.
    rows = [i for i, t in enumerate(table) if t]
    for a, b in zip(rows, rows[1:]):
        if b - a <= 6 and not any(ITEM.match(x) for x in flat[a + 1:b]):
            table[a:b] = [True] * (b - a)
    out, para, gap = [], "", False

    def flush():
        nonlocal para
        if para:
            out.append(para)
        para = ""

    i = 0
    while i < len(flat):
        if table[i]:
            flush()
            j = i
            while j < len(flat) and table[j]:
                j += 1
            block = [x.rstrip() for x in flat[i:j] if x.strip()]
            margin = min(len(x) - len(x.lstrip()) for x in block)
            out += [ROW + x[margin:] for x in block]
            i = j
            continue
        line = re.sub(r"\s+", " ", flat[i]).strip()
        if not line:
            gap = True
        else:
            if ITEM.match(line) or (gap and (not para or para[-1] in ".:;" or line[0].isupper())):
                flush()
            para = para + line if para.endswith("-") and not para.endswith(" -") else f"{para} {line}".strip()
            gap = False
        i += 1
    flush()
    return "\n".join(out)


def _definitions(section: dict) -> list[dict]:
    """A long list of defined terms becomes one entry per term, numbered "3.2 Lot Coverage"."""
    lines = section["lines"]
    starts = []
    for i, (_, line) in enumerate(lines):
        if DEFINED.match(line):
            j = i - 1
            while j >= 0 and not lines[j][1].strip():
                j -= 1
            if j >= 0 and len(lines[j][1].strip()) < 90:
                starts.append((j, i))
    if len(starts) < 10:
        return [section]
    out = [{**section, "lines": lines[:starts[0][0]]}]
    for (at, body), nxt in zip(starts, [s[0] for s in starts[1:]] + [len(lines)]):
        term = re.sub(r"\s+", " ", lines[at][1]).strip()
        out.append({"section": f'{section["section"]} {term}', "title": "Definition", "page": lines[at][0], "lines": lines[body:nxt]})
    return out


def split_sections(pages: list[str], first_page: int = 1) -> list[dict]:
    """Split page texts at numbered headings such as '5.3.1 Lot Coverage'."""
    found: list[dict] = []
    for number, lines in enumerate(_strip_running_lines(pages), 1):
        if number < first_page:
            continue
        skip = 0
        for i, line in enumerate(lines):
            if skip:
                skip -= 1
                continue
            m = HEADING.match(line)
            if m and not CONTENTS.search(line) and (m[2][0].isupper() or m[2][0] in "(\"“‘"):
                title = m[2].strip()
                body: list[tuple[int, str]] = []
                if _is_title(title):
                    # A title can wrap onto the next line.
                    while i + skip + 1 < len(lines) and (more := lines[i + skip + 1].strip()) and skip < 3 \
                            and _is_title(more) and not HEADING.match(more) and not COLUMNS.search(more) and not ITEM.match(more) and more[-1] not in ".:;":
                        title += " " + more
                        skip += 1
                else:
                    # The rule itself starts on the numbered line, so keep that line as text.
                    body = [(number, " " * m.start(2) + m[2])]
                    title = ""
                found.append({"section": m[1], "title": re.sub(r"\s+", " ", title), "page": number, "lines": body})
            elif found:
                found[-1]["lines"].append((number, line))
        if found:
            found[-1]["lines"].append((number, ""))
    # Repeated numbers (tables continued over pages) are merged.
    merged: dict[str, dict] = {}
    for s in (d for f in found for d in _definitions(f)):
        if s["section"] in merged:
            merged[s["section"]]["lines"] += [(s["page"], s["title"]), *s["lines"]]
        else:
            merged[s["section"]] = s
    out = []
    for s in merged.values():
        text = tidy([line for _, line in s["lines"]])
        title = s["title"]
        if not title:
            title = re.sub(r"\s+", " ", text)
            title = title if len(title) <= 72 else title[:72].rsplit(" ", 1)[0].rstrip(",;") + "…"
        end = max([s["page"], *(p for p, line in s["lines"] if line.strip())])
        out.append({"section": s["section"], "title": title, "text": text, "page": s["page"], **({"to": end} if end > s["page"] else {})})
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("pdf", type=Path)
    ap.add_argument("--slug", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--source", required=True)
    ap.add_argument("--consolidated", required=True, help="date of the bylaw consolidation")
    ap.add_argument("--first-page", type=int, default=1, help="PDF page where the rules start, to skip the contents")
    ap.add_argument("--data-dir", type=Path, default=DATA_DIR)
    args = ap.parse_args(argv)
    if not re.fullmatch(r"[a-z0-9-]+", args.slug):
        ap.error("--slug may only use a-z, 0-9 and -")
    out = args.data_dir / args.slug
    if (out / "zones.json").exists():
        sys.exit(f"{out} already exists. Choose another --slug so transcribed zones are not overwritten.")

    pages = pdf_pages(args.pdf)
    sections = split_sections(pages, args.first_page)
    if not sections:
        sys.exit("No numbered sections found. The PDF may be scanned; run OCR first.")
    out.mkdir(parents=True, exist_ok=True)
    meta = {"name": args.name, "status": "unverified", "source": args.source, "consolidated": args.consolidated}
    for name, data in (("meta.json", meta), ("bylaw.json", sections), ("zones.json", [])):
        (out / name).write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    empty = sum(not p.strip() for p in pages)
    print(f"{len(sections)} sections from {len(pages)} pages written to {out}")
    if empty:
        print(f"Warning: {empty} pages had no extractable text")
    print("Next: transcribe zones.json, have a planner check it, then set status to 'verified'.")


if __name__ == "__main__":
    main()
