# 5. Success metrics

Targets are **proposals**, not results. The only measurements so far are in the baseline table.

## North star

**Correct feasibility answers used in a decision, per month.** An answer counts when the user says it informed a go, no-go or redesign choice, multiplied by the share of a monthly sample that a planner marks correct. Volume without accuracy scores nothing.

## KPIs

| KPI | Target | How it is measured | Instrumented? |
| --- | --- | --- | --- |
| **Accuracy (launch gates)** | | | |
| Zone values matching the bylaw | 100% | Planner checks every value | Manual |
| Unit counts matching a planner's | At least 95% of 40 test lots; no overstatement above 1 unit | Blind comparison | Manual |
| AI answers judged correct | At least 95% of 50 real questions | Planner review; `evals/run.py --ai` for regressions | Partly |
| Answers with an unverified citation | Under 1% | `unverified_citations` in the API response | Returned, not logged |
| **User value** | | | |
| Time to a cited answer | Median under 2 minutes | Observed in interviews, then event timing | No |
| Users who can name the binding rule | At least 80% | Asked in testing | Manual |
| Would use it on their next lot | At least 3 of 5 pilot builders, confirmed by real use within 60 days | Follow-up | Manual |
| **Municipal value** | | | |
| Routine inquiries resolved without staff | Set after a 4-week baseline count | Counter log before and after | No |
| Staff time per what-if study | Half of baseline | Staff estimate, before and after | Manual |
| **Business** | | | |
| AI cost per answered question | Set once live usage is measured | API usage data | No |
| Time to load a new municipality | Under 5 working days, planner check included | Time log | Manual |

## Guardrails

Pause the affected municipality if any of these happen:

- A verified dataset is found to overstate capacity
- The bylaw was amended more than 30 days ago and the data has not been reviewed
- More than 5% of sampled answers state a rule the cited section does not support

## Baseline, 2026-12-31

Questions were written by the tool's author, not by users. Search was tuned while looking at the Barrie set, so the 14 questions held back are the fairer test.

| Measure | Barrie, 26 questions | Barrie, 14 held back | Sampleton (fictional), 19 |
| --- | --- | --- | --- |
| Right section in top 5 search results | 21 | 12 | 17 |
| Right section ranked first | 13 | 4 | 13 |
| AI answer accuracy | **Not measured:** needs Claude API credentials | Not measured | Not measured |

One miss is instructive: "My plan is one unit over the limit. What can I do?" does not find the variance section, because the question never uses a word like *variance* or *relief*. The assistant can search again with better terms; plain search cannot.

## Next instrumentation

Log question category, response time, citations flagged and a "was this useful for a decision?" prompt. Leave out question text by default, because it can reveal land deals.
