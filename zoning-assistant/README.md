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
- **What fits on a lot:** the maximum for the property as the City has it on file, or for a lot size you set where there is no map. It comes with the binding rule, the working for each rule, and the same lot in other zones. The count allows for landscaped strips, step-backs on upper floors, back yards, amenity area, private roads and shop space, so it asks about residential lots next door, the street width and back doors where they matter.
- **Works without Claude:** on a plain web host, the page answers from its own copy of the bylaw: the numbers for a zone, permitted uses, definitions, what fits on a lot, and otherwise the closest passages word for word.
- **Your own files:** add a PDF or text file and questions search it too. Files are read and stored in the person's browser. When Claude answers, it gets only the matching passages.
- **Check a building:** each rule passed, or missed and by how much.
- **Many lots and what-ifs:** total capacity from a CSV, before and after changing one rule.
- **Any address in Barrie:** type an address, or drag the building to a spot. The page says which zone applies, with any special provision or hold, and takes the lot's outline and size from the City's property map. The zone is stored with the address, so it still shows when the 3D view or the map can't.
- **What a building sits on:** drag the building to move it, or its dot to resize it. The page names the address or addresses under it and says when it goes beyond one lot, passes a setback or covers too much of the lot. The maximum never changes with the building, only with the lot.
- **Real surroundings:** the lot sits among real Barrie buildings and streets, loaded one area at a time. Load your own map as GeoJSON to use another place.

## Run it

Needs Python 3.10 or later. The page is for computers: phones, and windows under 760 px wide, get a note saying so.

```
cd zoning-assistant
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
uvicorn app.server:app --reload
```

Open http://localhost:8000. Without credentials everything works, and questions are answered from the stored text instead of by Claude. There is no login or rate limit, so keep it on your own machine.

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

The page uses `static/engine.js`, a copy of the calculator that responds while you drag. `tests/test_parity.py` fails if it disagrees with `engine.py`, so change both together. `static/app.js` runs the page, `static/theme.js` handles light and dark, `static/model.js` draws the 3D model with a bundled copy of three.js, and `static/surroundings.js` finds addresses and reads the map around the lot; none of them does any zoning maths. `static/answers.js` answers questions without AI, and `static/library.js` reads and stores the person's own files with a bundled copy of PDF.js.

## What is loaded for Barrie

- **Text:** all 1,099 sections of the July 31, 2026 consolidation, searchable, including property-specific provisions.
- **Numbers:** 16 zones (R1 to R5, RM1, RM1-SS, RM2, RM2-TH, RM3, RA1, RA2, MU1, MU2, NMU, C1), split into 35 building types or height classes where the limits differ.
- **Not entered:** RH, C2 to C5, industrial, institutional, open space and agricultural zones.
- **Zoning map, addresses and property lines:** 4,330 zones, 51,270 addresses and 50,027 property outlines from the City's open data. Contains information licensed under the Open Government Licence – Barrie.
- **Not applied:** property-specific provisions. The page names the ones on a property and links to their text, but the numbers are the standard ones for the zone. Land still under the Innisfil, Springwater or Oro-Medonte bylaws, or the Allandale permit bylaw, is named as such and gets no numbers.
- **Buildings and streets:** © OpenStreetMap contributors, Overture Maps Foundation (ODbL). Buildings with no recorded height are drawn 6 m tall.

## Add a municipality

1. Load the text (needs `pdftotext`, from the `poppler-utils` package): `python -m app.ingest bylaw.pdf --slug orillia --name "City of Orillia" --source URL --consolidated YYYY-MM-DD`. Use `--first-page` to skip the table of contents.
2. Transcribe each zone into `data/<slug>/zones.json`, using `data/barrie/zones.json` as the pattern. Use `forms` where limits differ by building type. Every value needs its section number, and loading fails if that section does not exist. `STANDARDS` in `app/engine.py` lists the rules the calculator knows. Put any other rule that could lower the count in `not_modelled`, and the page will say so.
3. Have a planner check every value, then set `status` to `verified` in `meta.json`.
4. Add questions in `evals/<slug>.json`.
5. Optional: `python -m app.fetch_map <slug> <longitude> <latitude> --city <name> --province CA-ON` downloads the buildings and streets of the whole city for the 3D view. Then `python -m app.fetch_zoning <slug> --zoning URL --addresses URL --parcels URL --credit "..."` adds the zone of every address from the municipality's ArcGIS layers. Run it again whenever the map is fetched again. Both need `pip install pyarrow shapely`.

## Hosting

This folder shares a repository with the DDN Construction website. A rule in `netlify.toml` returns 404 for it on that site. It would be better in its own repository.

- **Without AI:** `python -m app.export dist` writes the page as static files. Put `dist` on any web host; it needs no server, database or key.
- **With AI answers:** run the Python app and give it Claude API credentials. Add a login and a rate limit first.
