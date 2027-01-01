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
| M7 | Works without AI | Runs on a plain web host. Questions are answered from the stored bylaw with citations; the calculators are unaffected | Built. Finds the right section and fact for 23 of the 26 test questions. It matches words, so it misses some paraphrases and can't weigh two rules against each other |
| M8 | One real municipality, checked by a planner | A planner signs off on every zone value | Barrie: 16 zones entered and compared with the PDF. **Planner check not done: blocks any public launch** |
| **Should have** | | | |
| S1 | Same lot across zones | Ranked, with unknowns last | Built |
| S2 | Many lots and rule-change what-if | Bad rows reported by line; shows where another rule cancels the gain | Built |
| S3 | PDF loader | Splits numbered sections; never guesses zone numbers | Built; loaded Barrie's bylaw (1,099 sections) |
| S4 | Address to zone lookup | Correct zone from municipal open data | Built for all of Barrie: 51,270 addresses. Covers failures too: the zone shows without the map or the 3D view, and the page says what is missing |
| S5 | Site-specific exceptions and overlays | Exception rules override the base zone | The page names the special provisions and holds on the property and links to their text. Not applied to the numbers |
| S6 | Real surroundings in the 3D view | Lot sits on a real street among real buildings; accepts a GeoJSON map | Built for all of Barrie, loaded one area at a time |
| S7 | Rules about space on the lot | Strips, step-backs, back yards, private roads, shop space and ground-level amenity area come off the count | Built for every Barrie zone entered |
| S8 | The person's own files | PDFs and text files are stored and searched along with the bylaw; a scan is refused with the reason | Built. Kept in one browser, so not shared between devices. Numbers in a file never reach the calculator |
| S9 | What the building sits on | The maximum stays the same however the building is resized. The page names every address under it and warns when it goes beyond one lot | Built for all of Barrie. It does not work out a maximum for several lots combined |
| **Could have** | | | |
| C1 | Provincial overrides (Ontario additional residential unit rules) | Applied on top of the bylaw, with citations | Not started |
| C2 | PDF feasibility report | Includes working, citations and gaps | Not started |
| C3 | Alerts when a bylaw changes | Shows which saved lots are affected | Not started |

## Quality requirements

- **Accuracy:** launch gates are in [metrics](5-success-metrics.md).
- **Speed:** calculator results in under 1 second. Measured: 5,000 lots in about 0.4 s of engine time. AI answer time has not been measured.
- **Privacy:** questions go to the Claude API and may contain addresses or deal details. Say so before launch. The server stores no questions. Files a person adds stay in their browser; only the passages that match a question are sent.
- **Screens:** desktop only, in windows 760 px or wider. Phones get a page that says to use a computer, and load no map or bylaw data.
- **Accessibility:** WCAG 2.1 AA is the target; a full audit has not been done.
- **Security:** there is no login or rate limit, so do not expose it publicly as is. Each question costs money.

## Known limits of the calculation

- The count uses the property's real area and frontage, but treats it as a rectangle with interior side yards. The model draws the real outline. Corner-lot yards, easements, slopes and conservation limits are ignored.
- Frontage is measured from the City's property lines, 7 m back from the street as the bylaw defines it. It is not a survey.
- Floor area is treated as homes, less any share the bylaw reserves for shops. Extra commercial space a developer chooses to add is not taken off.
- Residential lots are assumed next door on every side, and the street allowance is assumed to be 20 m wide, until someone says otherwise. Both are the cautious choice.
- Height is converted at 3 m per storey by default.
- Landscaped strips, step-backs, back yards, amenity area, private roads and shop floor space are measured with simple shapes: a rectangular lot, one building, parking behind it. A site plan can lose a little more space to corners and turning.
- **Check a design** compares totals only. It cannot tell where things sit on the lot, so it lists setbacks, strips and step-backs as not checked.
- Neighbouring buildings are scenery and do not affect the count. Buildings without a recorded height are drawn 6 m tall.
- Net and gross hectare definitions differ between bylaws and must be checked when loading data.

## Release plan

| Stage | Exit condition |
| --- | --- |
| 0. Prototype | Runs end to end on test data. Done |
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
6. **Next to residential lots:** the wider yards and strips apply wherever the person says a residential lot adjoins, and by default on every side.
7. **Step-backs in MU1 and MU2 (s. 5.4.3.1):** the 45 degree plane is measured from the front and rear yard lines, and every step is at least 3 m.
8. **Shops in C1-1 and C1-2 (s. 6.3.2):** "50% of lot area" is read as ground covered by commercial uses. Where the yards leave less than that, the count is 0.
9. **Back doors (s. 5.3.3.2):** the 7 m of landscaping is as wide as the home, on top of all other landscaping. It is assumed for townhouses and off for apartments.
10. **Private road (s. 5.2.5.2):** 6.4 m wide, from the street to the back of the building.
11. **Amenity area in MU, NMU and RM3:** balconies, roofs or indoor space can meet it, so it does not lower the count.

## Open questions

1. Who is liable for a wrong answer, and what wording do counsel and the municipality need?
2. May the bylaw text be redistributed? Check each municipality's terms.
3. Who pays: builders per report, or municipalities per year?
4. Who re-checks the data after each amendment, and how quickly?
