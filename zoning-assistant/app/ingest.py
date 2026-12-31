"""Turn a bylaw PDF into a dataset folder.

    python -m app.ingest bylaw.pdf --slug barrie --name "City of Barrie" --source URL --consolidated 2026-07-31

This writes the searchable text and an EMPTY zones.json. Zone numbers are left for a
person to transcribe, because tables extracted from PDFs lose their columns and
footnotes, and a misread column would silently produce a wrong unit count.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

from .store import DATA_DIR

HEADING = re.compile(r"^\s*(\d{1,2}(?:\.\d{1,3}){1,5})\.?\s+([A-Z][^\n]{2,120})$")


def split_sections(pages: list[str]) -> list[dict]:
    """Split page texts at numbered headings such as '5.3.1 Lot Coverage'."""
    found: list[dict] = []
    current = None
    for number, page in enumerate(pages, 1):
        for line in page.splitlines():
            m = HEADING.match(line)
            # Dot leaders or a trailing page number mean a table-of-contents entry.
            if m and not re.search(r"\.{3,}|\s\d+(-\d+)?\s*$", line):
                current = {"section": m[1], "title": m[2].strip(), "text": "", "page": number}
                found.append(current)
            elif current and line.strip():
                current["text"] += line.strip() + "\n"
    # Repeated numbers (running headers, tables continued over pages) are merged.
    merged: dict[str, dict] = {}
    for s in found:
        if s["section"] in merged:
            merged[s["section"]]["text"] += "\n" + s["title"] + "\n" + s["text"]
        else:
            merged[s["section"]] = s
    for s in merged.values():
        s["text"] = s["text"].strip()
    return list(merged.values())


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("pdf", type=Path)
    ap.add_argument("--slug", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--source", required=True)
    ap.add_argument("--consolidated", required=True, help="date of the bylaw consolidation")
    ap.add_argument("--data-dir", type=Path, default=DATA_DIR)
    args = ap.parse_args(argv)
    if not re.fullmatch(r"[a-z0-9-]+", args.slug):
        ap.error("--slug may only use a-z, 0-9 and -")
    out = args.data_dir / args.slug
    if (out / "zones.json").exists():
        sys.exit(f"{out} already exists. Choose another --slug so transcribed zones are not overwritten.")

    from pypdf import PdfReader

    pages = [p.extract_text() or "" for p in PdfReader(args.pdf).pages]
    sections = split_sections(pages)
    if not sections:
        sys.exit("No numbered sections found. The PDF may be scanned; run OCR first.")
    out.mkdir(parents=True, exist_ok=True)
    meta = {"name": args.name, "status": "unverified", "source": args.source, "consolidated": args.consolidated}
    for name, data in (("meta.json", meta), ("bylaw.json", sections), ("zones.json", [])):
        (out / name).write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    empty = sum(not p.strip() for p in pages)
    print(f"{len(sections)} sections from {len(pages)} pages written to {out}")
    if empty:
        print(f"Warning: {empty} pages had no extractable text")
    print("Next: transcribe zones.json, have a planner check it, then set status to 'verified'.")


if __name__ == "__main__":
    main()
