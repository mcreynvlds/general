# 2. User research

> **Status: desk research only. No users have been interviewed.** Personas and needs below are hypotheses. Section 4 is the plan to test them. Do not present them as findings until that is done.

## 1. What desk research shows

| Finding | Source | Confidence |
| --- | --- | --- |
| Approval delay has a large per-unit cost | [Altus/BILD 2024, via RENX](https://renx.ca/bild-sees-progress-in-gta-municipal-approval-wait-times) | Medium: commissioned by an industry group, GTA only |
| Site plan review averages 23 months against a 60-day provincial timeline | [OAA/Altus, via Daily Commercial News](https://canada.constructconnect.com/dcn/news/associations/2025/05/site-plan-approval-delays-costing-ontarios-economy-3-5b-a-year-oaa) | Medium: industry association |
| Barrie staff say existing standards cause recurring variance and site-specific applications | [Barrie 360](https://barrie360.com/barrie-housing-forward-zoning-changes-neighbourhood-concerns/) | Medium: news report of a staff presentation |
| Residents raise neighbourhood character concerns about density changes | [BarrieToday](https://www.barrietoday.com/local-news/city-wide-zoning-bylaw-getting-targeted-update-but-comes-with-pushback-13116194) | Medium: news report |
| Retrieval reduces but does not remove AI errors in legal research | [Magesh et al.](https://law.stanford.edu/publications/hallucination-free/) | High for US legal tools; an analogy for bylaws |
| Chatbots cut municipal zoning workload | Vendor case studies only | Low: not relied on |

## 2. Alternatives people have

| Option | Good at | Gap we aim for |
| --- | --- | --- |
| Bylaw PDF and a phone call | Authoritative, free | Slow; no calculation |
| Planning consultant | Judgment, accountability | Cost and wait at the "is it worth a look?" stage |
| [Ratio.City](https://www.esri.ca/en-ca/products/specialized-applications/ratio-city) (Esri Canada) | Maps, massing; vendor cites 50 municipalities | Likely more than a small builder needs (to test) |
| [Deepblocks](https://www.aecplustech.com/tools/deepblocks/alternatives), Archistar and similar | Parcel screening, massing, pro forma | Canadian small-city coverage unclear (to test) |
| General AI chat | Plain English | No assurance that it used the current bylaw or did the maths correctly |

Our bet is narrow: **show the binding rule and its citation**, for places too small to be a priority for the large platforms.

## 3. Provisional personas

**Small builder (primary).** Does a few projects a year with no planner on staff. *When I find a lot, I want to know the likely unit count and the blocker, so I can decide whether to pay for real due diligence.* Riskiest assumption: they would trust the number enough to act on it.

**Municipal planner (secondary, likely buyer).** Handles inquiries and policy work. *When council asks what a change would do, I want before-and-after capacity, so I can answer with evidence.* Riskiest assumption: they can export a parcel list and are allowed to use a tool like this.

**Homeowner (tertiary).** Asks once. *When I want a suite, I want a clear yes or no and the next step.* Riskiest assumption: they know their zone. Without a map lookup they may stop there.

## 4. Interview plan

**Who:** 5 small builders, 4 municipal planners or counter staff, 3 homeowners who recently looked into a suite. 40 minutes each.
**Where to find them:** DDN's trade contacts, the local home builders' association, the planning counter. DDN's contacts share its viewpoint, so cap them at 2.

**Part A: what happened last time (20 min).** Ask about real events, not opinions about the idea.
1. Tell me about the last lot you looked at. What did you need to know first?
2. How did you find out what the zoning allowed? Show me, if you can.
3. How long did it take, and what did it cost?
4. When were you last wrong about zoning? What happened?
5. *Planners:* what are the last five inquiries you answered? How long did each take?
6. *Planners:* when did council last ask what a rule change would do? How did you answer?

**Part B: try it (15 min).** Give a lot and zone. Task: "Should you make an offer?" Watch without helping. Record time to answer, whether they name the binding rule, whether they open the citation, and whether they notice "Not evaluated".

**Part C: trust (5 min).** What would you do next with this answer? What would you need to see before relying on it?

## 5. What would change our minds

| Hypothesis | Drop or rethink if |
| --- | --- |
| Early zoning checks are a real pain | Fewer than 3 of 5 builders spent over an hour or paid someone last time |
| The binding rule matters more than the raw count | Fewer than 6 of 12 people mention it unprompted |
| Citations create trust | People act on the number without opening any source |
| Planners need the what-if tool | Fewer than 2 of 4 had such a request in the past year |
| Not knowing the zone is a minor problem | More than 3 of 12 cannot supply it: map lookup becomes the top priority |

These thresholds suit a small directional study. They are not statistically meaningful.
