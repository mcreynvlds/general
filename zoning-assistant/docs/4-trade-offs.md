# 4. Trade-offs

| Decision | Chosen | Rejected | What we give up | Revisit when |
| --- | --- | --- | --- | --- |
| Who does the maths | Tested code; the AI calls it | Let the AI calculate | Only rules in the data model can be calculated | Many real rules do not fit the model |
| Where zone numbers come from | A person transcribes, a planner checks | AI extracts tables from the PDF | Slow and costly per municipality | An extraction method matches a planner on every value in a full bylaw. AI drafts with human review are the likely middle ground |
| When data is missing | Say "not evaluated" | Assume a typical value | Some answers feel incomplete | Never for bylaw limits |
| Coverage | One place, done properly | Many places, thinly | A smaller market at first | The first municipality is verified and in use |
| Finding bylaw text | Keyword search with synonyms | Vector embeddings | Misses some paraphrases (see baseline in [metrics](5-success-metrics.md)) | Real questions show search misses the AI cannot recover from by rephrasing |
| The person's own files | Read and stored in their browser | Upload to our server | Not shared between devices or people, and clearing the browser removes them | Teams need to share files, which also needs accounts |
| AI hosting | Loop runs in our server, on the Messages API | Hosted agent service | We run the server | Work becomes long-running, such as reading whole application packages |
| Model | Claude Opus 5.6 | Cheaper models | Higher cost per question; it also requires 30-day data retention | The eval shows a cheaper model is as accurate. Set `ZONING_MODEL` to test |
| Citation check | Confirms the section was looked up | A second AI judging every claim | Does not prove the section supports the claim, so the text is shown beside the answer | Reviews find misread sections |
| Zones with several building types | Each type has its own limits, and a zone shows its best one | One set of numbers per zone | The best type may not be what the builder wants, so the type is always named | Interviews show people start from the building, not the zone |
| Surroundings | Real buildings from open map data, as scenery | A made-up street, or a full 3D city model | The map is a copy with a date on it, so a recent rezoning can be missing | The City offers a live feed the page may use |
| Rules about space on the lot | Measured with simple shapes, asking three short questions about the site | Listing them as unmeasured, or asking for a site plan | The count is an estimate that a real layout can miss slightly | Site plans can be uploaded |
| Lot shape | Real outline in the model; a rectangle of the same area and frontage in the count | Real outline in both | The count can be off on irregular and corner lots | A planner finds real lots where the count is wrong because of their shape |
| Showing the result | 3D massing model inside the zoning envelope, with a section drawing | Numbers and tables only | A realistic building can look like an approved design, so it is labelled illustrative | People treat the drawing as a design |
| Screens | Desktop only, from 760 px wide. Anything smaller gets a page that says to use a computer | A phone layout | No quick look-ups on site or in a meeting from a phone | Interviews show people need an answer while standing on the lot |
| Stack | Python, one HTML page, three.js for the model, JSON files | React, database | No accounts or saved projects | Pilots need them |

## The central tension: useful or safe

A tool that refuses to commit is useless, and one that sounds certain is dangerous. We commit to a number, then show the rule, the working and the gaps beside it. The risk is that people read only the big number. Interview Part B tests exactly that.

## A second tension: two customers

Builders want the maximum. Municipalities want the correct reading. If those ever pull the product in different directions, accuracy wins, because builders lose too when a number does not survive review.
