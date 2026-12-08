# Incident workbench design review

Three Arena rounds produced eight browser prototypes. An independent judge scored each criterion from 1 to 5. The scores compare these proposals with one another. They are design judgments, without a user study or a measured comparison to commercial products.

| Round             | Criteria in score order                                        | A                 | B                 | C                 |
| ----------------- | -------------------------------------------------------------- | ----------------- | ----------------- | ----------------- |
| Inbox             | Hierarchy, scanning, filters, actions, narrow screens          | 4 / 5 / 4 / 5 / 4 | 4 / 4 / 5 / 3 / 2 | 5 / 4 / 4 / 3 / 1 |
| Handoff           | Evidence, editing, safe changes, phone access                  | 4 / 5 / 5 / 4     | 4 / 3 / 2 / 3     | 4 / 4 / 3 / 4     |
| Reports and rules | Comprehension, finding rules, accurate drilldowns, consistency | 4 / 4 / 4 / 4     | —                 | 4 / 4 / 2 / 4     |

The implementation follows the judge’s choice of A as the starting point in each round. The third round compared two proposals. The final shell uses the same workspace frame and monochrome theme as NYC Taxi.

## What carried over

- **Inbox.** All three proposals paired the queue with evidence. A left the most room for incidents. B contributed compact filters and C made ownership explicit. The preview can be switched off for column comparisons. Phones open the ticket directly.
- **Handoff.** A kept evidence beside one staged edit. B made the saved activity easy to distinguish from the draft. C showed pending changes and named the affected tickets. A single save keeps assignment and notes together. A two-reading comparison uses the actual opening observation. A continuous metric chart would require history the app lacks.
- **Reports and rules.** A kept the period and parent totals consistent across drilldowns. C contributed daily bars, device and version rankings, and clearer inherited conditions. Taxi inspired the grouped metric strip and filter surface. Search matches rule names, conditions, severity and automatic resolution, including ancestors.

## Verification

The incident browser suite exercises search, grouping, keyboard access, individual and bulk edits, conflicts, rule changes, chart inspection and report drilldowns. The production preview was also checked in Chromium and WebKit at 320, 390, 768, 1024, 1200 and 1440 pixels, including browser storage across reloads. The shared shell was compared with the Taxi demo in light and dark mode.

## Rule workspace

We compared three layouts for the same CPU threshold change. The guided document gave the clearest separation between the version under review and the version detecting incidents. The independent reviewer also chose it. We kept the compact catalog and side-by-side SQL and pipeline controls from the tabbed prototype, and the observation comparison and family navigation from the split view.

The editor occupies the page so authors can test unsaved changes while reading the SQL. Submitting one telemetry sample still fits a dialog. Definition, Review and Incidents each have a linkable view. A permanent second sidebar took too much space on phones.

The first integrated browser pass exposed misaligned catalog columns and put approval ahead of evidence on phones. The next pass aligned the columns, shortened the comparison controls, showed changed observations directly and placed the mobile decision after the evidence. Browser tests cover draft preview, navigation, review, publication and report drilldowns.
