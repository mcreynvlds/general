"""Write the page as static files: python -m app.export OUT_DIR (no server needed to view it)."""
import json
import shutil
import sys
from pathlib import Path

from .server import ROOT, SCRIPTS, page_data

if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    for name in ("index.html", *SCRIPTS, "vendor/three.LICENSE.txt"):
        (out / name).parent.mkdir(exist_ok=True)
        shutil.copy(ROOT / "static" / name, out / name)
    (out / "bylaws.json").write_text(json.dumps(page_data(), ensure_ascii=False, indent=1), encoding="utf-8")
