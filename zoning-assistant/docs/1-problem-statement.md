# 1. Problem statement

**People deciding whether housing is worth building cannot quickly find out what the zoning bylaw allows, or which rule is stopping them.**

The answer is public, but it is spread across permitted-use tables, standards tables, footnotes, parking rules, definitions and amendments. The number people want ("how many units?") is not written anywhere. It has to be worked out from several rules at once, and only the tightest one matters.

## Who has the problem

| Who | The question | What happens today (hypothesis, see [research](2-user-research.md)) |
| --- | --- | --- |
| Small builder or developer | "Is this lot worth an offer?" | Reads the PDF, calls the city, or pays a planner before knowing if the site works |
| Homeowner | "Can I add a suite?" | Calls the planning counter |
| Municipal planner | "What would raising the density limit really add?" | Builds a one-off spreadsheet or GIS study |

## Why it matters

- **Delay is expensive.** Altus Group's 2024 work for BILD put each month of approval delay in the GTA at about $2,673 to $5,576 per unit, with approvals averaging 20 months ([RENX](https://renx.ca/bild-sees-progress-in-gta-municipal-approval-wait-times)). This tool does not shorten approvals. It aims to stop non-viable or non-compliant schemes earlier, before they spend time in that queue.
- **Rules are changing now.** Barrie's proposed "Housing Forward" amendment would raise density in residential multiple zones from 53 to 70 units per net hectare. A staff report is expected in the first quarter of 2027 ([Barrie 360](https://barrie360.com/barrie-housing-forward-zoning-changes-neighbourhood-concerns/)). Staff there also link current requirements to repeated minor variance and site-specific requests.
- **Generic AI is risky here.** A Stanford-led study found specialist legal research tools with retrieval still hallucinated on 17% to 33% of queries ([preprint](https://arxiv.org/html/2405.20362v1)). A wrong unit count can mean a bad land purchase.

## What we do not know

We found no independent figure for how many zoning inquiries Canadian municipalities handle or how long each takes, and no evidence measuring how much zoning complexity itself adds to timelines. Published chatbot savings came from vendors and are not used here.

## Success in one sentence

A non-planner gets a cited answer to "what can I build here, and what is stopping me?" in under two minutes, and a planner reviewing it agrees with the number.
