"""Golden-question eval.

    python -m evals.run           retrieval only: free, no credentials
    python -m evals.run --slug barrie --set barrie-heldout    questions search was not tuned on, retrieval only
    python -m evals.run --ai      full answers: calls the Claude API and costs money
"""
import argparse
import json
import re
from pathlib import Path

from app import assistant
from app.store import load


def has(text, options):
    return any(re.search(rf"(?<![\w.]){re.escape(o)}(?![\w]|\.\d)", text, re.I) for o in options.split("|"))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--slug", default="sampleton")
    ap.add_argument("--set", help="question file in evals/, if not the municipality's own")
    ap.add_argument("--ai", action="store_true")
    args = ap.parse_args()
    bylaw = load(args.slug)
    cases = json.loads((Path(__file__).parent / f"{args.set or args.slug}.json").read_text(encoding="utf-8"))
    if not args.ai:
        cases = [c for c in cases if c["section"]]
        ranks = []
        for c in cases:
            found = [s["section"] for s in bylaw.search(c["q"], 5)]
            ranks.append(found.index(c["section"]) + 1 if c["section"] in found else None)
            if ranks[-1] is None:
                print(f"MISS  {c['q']}  wanted {c['section']}, got {found}")
        n = len(cases)
        print(f"Right section first: {sum(r == 1 for r in ranks)}/{n}")
        print(f"Right section in top 5: {sum(r is not None for r in ranks)}/{n}")
        return
    correct = cited = clean = 0
    for c in cases:
        r = assistant.ask(bylaw, c["q"])
        ok = all(has(r["answer"], e) for e in c["expect"])
        src = c["section"] is None or c["section"] in [s["section"] for s in r["sources"]]
        correct, cited, clean = correct + ok, cited + src, clean + (not r["unverified_citations"])
        if not (ok and src) or r["unverified_citations"]:
            print(f"CHECK {c['q']}\n      {r['answer'][:300]!r}\n      unverified: {r['unverified_citations']}")
    n = len(cases)
    print(f"Contains the expected fact: {correct}/{n}   (keyword check: read the answers too)")
    print(f"Cites the right section: {cited}/{n}\nNo unverified citations: {clean}/{n}")


if __name__ == "__main__":
    main()
