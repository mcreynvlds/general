# 3. Product requirements

**Version** 0.1, prototype. **Date** 2026-12-31. Priorities depend on [user research](2-user-research.md) that has not been done yet.

## Goals

1. Tell a user how many units a lot could hold, which rule limits it, and where that rule is written.
2. Answer plain-English bylaw questions using only the loaded bylaw.
3. Show a municipality what a rule change would do across many lots.

## Not goals

- Zoning certificates, legal advice or permit decisions
- Replacing planners
- Building design or financial pro formas. The 3D model shows the limits at true scale, but the building in it is illustrative
- Predicting whether a variance or rezoning would be approved

## Requirements

| # | Requirement | Acceptance test | Status |
| --- | --- | --- | --- |
| **Must have** | | | |
| M1 | Unit capacity with binding rule | Tightest limit wins; counts round down; each limit shows its working and section | Built |
| M2 | Unknown is never "no limit" | Missing rules are listed as not evaluated; no limits at all gives "unknown" | Built |
| M3 | Check a proposed building | Each rule: meets, misses by how much, or not provided. Missing inputs never pass | Built |
| M4 | Plain-English questions | Answer cites sections; numbers come from the engine | Built; tested against a scripted API, not yet against live Claude |
| M5 | Citation check | A cited section the assistant never looked up is flagged to the user | Built |
| M6 | Data status always visible | Fictional, unverified or verified banner on every screen | Built |
| M7 | Works without AI | Failure falls back to bylaw search; the calculators are unaffected | Built |
| M8 | One real municipality, checked by a planner | A planner signs off on every zone value | Barrie: 16 zones entered and compared with the PDF. **Planner check not done: blocks any public launch** |
| **Should have** | | | |
| S1 | Same lot across zones | Ranked, with unknowns last | Built |
| S2 | Many lots and rule-change what-if | Bad rows reported by line; shows where another rule cancels the gain | Built |
| S3 | PDF loader | Splits numbered sections; never guesses zone numbers | Built; loaded Barrie's bylaw (1,099 sections) |
| S4 | Address to zone lookup | Correct zone from municipal open data | Not started. Addresses named in property-specific provisions can be searched |
| S5 | Site-specific exceptions and overlays | Exception rules override the base zone | Text searchable, and the page says how many provisions change each zone. Not applied to the numbers |
| S6 | Real surroundings in the 3D view | Lot sits on a real street among real buildings; accepts a GeoJSON map | Built for downtown Barrie |
| **Could have** | | | |
| C1 | Provincial overrides (Ontario additional residential unit rules) | Applied on top of the bylaw, with citations | Not started |
| C2 | PDF feasibility report | Includes working, citations and gaps | Not started |
| C3 | Alerts when a bylaw changes | Shows which saved lots are affected | Not started |

## Quality requirements

- **Accuracy:** launch gates are in [metrics](5-success-metrics.md).
- **Speed:** calculator results in under 1 second. Measured: 5,000 lots in about 0.1 s of engine time. AI answer time has not been measured.
- **Privacy:** questions go to the Claude API and may contain addresses or deal details. Say so before launch. The server stores no questions.
- **Accessibility:** WCAG 2.1 AA is the target; a full audit has not been done.
- **Security:** there is no login or rate limit, so do not expose it publicly as is. Each question costs money.

## Known limits of the calculation

- Lots are treated as rectangles with interior side yards. Corner lots, easements, slopes and conservation limits are ignored.
- All floor area is treated as residential, which overstates mixed-use sites. Zones can carry a note that says so.
- Height is converted at 3 m per storey by default.
- Rules that depend on a building's design (step-backs, amenity area, commercial share, landscaped strips) are listed beside the result but not measured, so the real count can be lower.
- The map is scenery. It does not carry zoning, and moving the lot does not change the zone. Buildings without a recorded height are drawn 6 m tall.
- Net and gross hectare definitions differ between bylaws and must be checked when loading data.

## Release plan

| Stage | Exit condition |
| --- | --- |
| 0. Prototype | Runs end to end on fictional data. Done |
| 1. Barrie data (now) | Residential zones transcribed (done), eval extended to Barrie (done), planner-checked (**not done**) |
| 2. Interviews and pilot | 12 interviews done; 5 builders use it on real lots |
| 3. Municipal pilot | One planning department tests inquiries and one what-if |

## For the planner to check first

These are readings of the Barrie bylaw that a planner could disagree with:

1. **"Up to four homes" (s. 5.2.1.1)** is applied to houses and small buildings, not to apartments or townhouses.
2. **RA1-1 walk-ups:** which density limit applies.
3. **RM3 frontage (s. 14.5.6):** read as per lot, except back-to-back townhouses, where it is per home.
4. **NMU:** the front yard for homes at street level, and the parking rate.
5. **C1:** the 3 m landscaped strip for apartments (s. 6.3.7.1) is applied to every apartment.
6. **Rear neighbours:** larger yards beside residential zones are noted, not assumed.

## Open questions

1. Who is liable for a wrong answer, and what wording do counsel and the municipality need?
2. May the bylaw text be redistributed? Check each municipality's terms.
3. Who pays: builders per report, or municipalities per year?
4. Who re-checks the data after each amendment, and how quickly?
