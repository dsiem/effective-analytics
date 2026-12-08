# Incident workbench design review

## Desktop workspace

The inbox owns queue selection. Each incident has a linkable workspace with its opening evidence, live selection, event sequence, activity and handoff. Fleet exploration has a separate entry point. Existing investigation links still open their saved scope.

Desktop density takes priority. Mobile browsers fit a 1280-pixel layout and allow zoom. Container queries still adapt the queue and charts when desktop panels shrink. The earlier prototypes below document how the design evolved.

### Navigation and ownership

Reports opens first and sits above Operations. Operations groups the inbox, its open queues and fleet exploration. Configuration contains detection rules. Queue links stay available in the collapsed sidebar. An incident link carries its originating inbox filters so related investigations can return to the same queue.

The demo keeps the previously saved responder when available and otherwise uses Maya Chen. It supplies the name for new incident activity and selects which personal shortcuts to display. The workspace stores these shortcuts with the existing view format. Older views without a responder remain shared. This separation is for convenience. The demo has no access controls.

Saved conclusions belong to the incident. Each edit records the revision it started from. A newer shared conclusion requires the author to review it before replacing it. The original evidence and prior conclusions remain available through the evidence trail and activity history.

## Earlier prototypes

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

We compared a guided document, a tabbed editor and a split view. The document gave authors space to test unsaved SQL while reading the definition. We kept the compact catalog, family navigation and side-by-side version comparisons. Submitting one telemetry sample still fits a dialog.

The first design put a threshold or log matcher beside the SQL. That assumed one simple implementation per rule. A production job can share computation across many rules, use arbitrary code and ship on its own schedule. The full-page editor now owns the event, reference and incident policy. Definition, Review, Pipeline and Incidents each have a linkable view.

Publishing puts the approved version in the engineering queue. Pipeline shows the published contract and accepts a release report. Storing reports separately lets an engineer replace a job without reopening review, or continue running an earlier release while a newer definition awaits implementation. A manual report, a comparison on retained inputs and actual job health answer different questions. Only the first two are available here.
