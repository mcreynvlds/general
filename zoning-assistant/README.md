# Zoning feasibility assistant

Ask a zoning bylaw questions in plain English, and find out how many units a lot can hold and **which rule is the limit**.

**Prototype.** It ships with a fictional bylaw. Do not use it for real decisions until a real dataset has been checked by a planner.

## Product documents

1. [Problem statement](docs/1-problem-statement.md)
2. [User research](docs/2-user-research.md): desk research and an interview plan; no interviews yet
3. [Product requirements](docs/3-prd.md)
4. [Trade-offs](docs/4-trade-offs.md)
5. [Success metrics](docs/5-success-metrics.md)

## What it does

- **Ask the bylaw:** Claude looks up the rules and answers with citations. Citations it never looked up are flagged.
- **What fits on a lot:** drag the lot size and see it redrawn, with maximum units, the binding rule, the working for each rule, and the same lot in other zones.
- **Check a building:** each rule passed, or missed and by how much.
- **Many lots and what-ifs:** total capacity from a CSV, before and after changing one rule.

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

The page uses `static/engine.js`, a copy of the calculator that responds while you drag. `tests/test_parity.py` fails if it disagrees with `engine.py`, so change both together. `static/app.js` runs the page and `static/model.js` draws the 3D model with a bundled copy of three.js; neither does any zoning maths. `python -m app.export dist` writes the page as static files.

## Add a municipality

1. Load the text: `python -m app.ingest bylaw.pdf --slug barrie --name "City of Barrie" --source URL --consolidated YYYY-MM-DD`
2. Transcribe each zone into `data/<slug>/zones.json`, using `data/sampleton/zones.json` as the pattern. Every value needs its section number, and loading fails if that section does not exist.
3. Have a planner check every value, then set `status` to `verified` in `meta.json`.
4. Add questions in `evals/<slug>.json`.

## Hosting

This folder shares a repository with the DDN Construction website. A rule in `netlify.toml` returns 404 for it on that site. The app needs a Python host, and would be better in its own repository.
