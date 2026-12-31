# Homebase

A zoning feasibility assistant. Ask a zoning bylaw questions in plain English, and find out how many units a lot can hold and **which rule is the limit**.

**Prototype.** It ships with the City of Barrie's Zoning By-law 2009-141. **No planner has checked the Barrie numbers yet**, so do not use them for real decisions.

## Product documents

1. [Problem statement](docs/1-problem-statement.md)
2. [User research](docs/2-user-research.md): desk research and an interview plan; no interviews yet
3. [Product requirements](docs/3-prd.md)
4. [Trade-offs](docs/4-trade-offs.md)
5. [Success metrics](docs/5-success-metrics.md)

## What it does

- **Ask the bylaw:** Claude looks up the rules and answers with citations. Citations it never looked up are flagged.
- **What fits on a lot:** drag the lot size and see it redrawn, with maximum units, the binding rule, the working for each rule, and the same lot in other zones. The count allows for landscaped strips, step-backs on upper floors, back yards, amenity area, private roads and shop space, so it asks about residential lots next door, the street width and back doors where they matter.
- **Check a building:** each rule passed, or missed and by how much.
- **Many lots and what-ifs:** total capacity from a CSV, before and after changing one rule.
- **Real surroundings:** the lot sits among real downtown Barrie buildings and streets. Load your own map as GeoJSON to use another place.

## Run it

Needs Python 3.10 or later.

```
cd zoning-assistant
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
uvicorn app.server:app --reload
```

Open http://localhost:8000. Without credentials everything works except AI answers, which fall back to bylaw search. There is no login or rate limit, so keep it on your own machine.

```
pytest                        # tests
python -m evals.run           # search quality, free
python -m evals.run --ai      # answer quality, uses paid API calls
```

## How it fits together

```
question -> assistant.py (Claude) -> search, zone and calculator tools -> cited answer
forms    -> server.py             -> engine.py (plain arithmetic)      -> units and binding rule
                                     store.py (data/<municipality>/*.json)
```

The page uses `static/engine.js`, a copy of the calculator that responds while you drag. `tests/test_parity.py` fails if it disagrees with `engine.py`, so change both together. `static/app.js` runs the page, `static/theme.js` handles light and dark, `static/model.js` draws the 3D model with a bundled copy of three.js, and `static/surroundings.js` reads the map around the lot; none of them does any zoning maths. `python -m app.export dist` writes the page as static files.

## What is loaded for Barrie

- **Text:** all 1,099 sections of the July 31, 2026 consolidation, searchable, including property-specific provisions.
- **Numbers:** 16 zones (R1 to R5, RM1, RM1-SS, RM2, RM2-TH, RM3, RA1, RA2, MU1, MU2, NMU, C1), split into 35 building types or height classes where the limits differ.
- **Not entered:** RH, C2 to C5, industrial, institutional, open space and agricultural zones.
- **Not included:** the zoning map. You pick the zone; the tool cannot say which one a property is in, and it does not apply property-specific provisions to the numbers.
- **Buildings around the lot:** © OpenStreetMap contributors, Overture Maps Foundation (ODbL). 440 of 1,353 buildings have no recorded height and are drawn 6 m tall.

## Add a municipality

1. Load the text (needs `pdftotext`, from the `poppler-utils` package): `python -m app.ingest bylaw.pdf --slug orillia --name "City of Orillia" --source URL --consolidated YYYY-MM-DD`. Use `--first-page` to skip the table of contents.
2. Transcribe each zone into `data/<slug>/zones.json`, using `data/barrie/zones.json` as the pattern. Use `forms` where limits differ by building type. Every value needs its section number, and loading fails if that section does not exist. `STANDARDS` in `app/engine.py` lists the rules the calculator knows. Put any other rule that could lower the count in `not_modelled`, and the page will say so.
3. Have a planner check every value, then set `status` to `verified` in `meta.json`.
4. Add questions in `evals/<slug>.json`.
5. Optional: `python -m app.fetch_map <slug> <longitude> <latitude>` downloads real buildings for the 3D view. It needs `pip install pyarrow shapely`.

## Hosting

This folder shares a repository with the DDN Construction website. A rule in `netlify.toml` returns 404 for it on that site. The app needs a Python host, and would be better in its own repository.
