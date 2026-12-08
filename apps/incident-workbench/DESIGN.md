# Incident workbench design review

## Following a change through the app

A rule editor sends `M.EditDefinition({ draft })`. The message takes a `RuleDraft`, so a telemetry submission cannot enter the rule history. Both forms share field controls. Each owns its validation and actions.

| When you change                 | Start here                                                                                                                                                              |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A route or the docked workspace | `workbench-view.ts` renders the current model. `main.ts` handles navigation and assembles the Effect UI component.                                                      |
| Reports or rule navigation      | `reporting.ts` groups incidents by family. `incident-report.ts` renders charts. `rule-pages.ts` renders the rule list and tabs.                                         |
| A message or a draft            | `model.ts` defines the message and state schemas. `rule-update.ts` and `draft-update.ts` handle edits.                                                                  |
| What happens after a save       | `save-update.ts` applies the result to the current screen. `workbench-effects.ts` runs commands and subscriptions.                                                      |
| What gets stored                | `snapshot.ts` upgrades stored data. `changes.ts` applies edits and advances the revision. `rule-changes.ts` owns rule publication and review.                           |
| A query in the browser          | `worker-protocol.ts` defines the messages. `rule-run.ts` runs one check per worker. `investigation-source.ts` reuses PostgreSQL while the observations page stays open. |

The queue, investigation and rule editor share one workspace revision. Keeping one component lets a save finish after navigation without losing drafts on other screens. The save command carries the submitted draft key. Its completion handler can clear that draft even if the user has since opened another rule.

Rule links carry the list search, status and reporting period. A responder can open a rule, switch tabs, reload and return to the same filtered list.

The desktop views share search fields, status filters and empty states. Each screen still owns its filter meanings and URL parameters. A docked panel can be narrow even on a large monitor, so its controls respond to the available panel width.

## Desktop workspace

The inbox owns queue selection. Each incident has a linkable workspace with its opening evidence, live selection, event sequence and activity. When assigning an incident, a responder can add the saved investigation and selected evidence to the same activity note. Fleet exploration has a separate entry point. Existing investigation links still open their saved scope.

Incident Workbench supports desktop browsers only. Container queries adapt the queue and charts when desktop panels shrink. The earlier prototypes below document how the design evolved.

### Navigation and ownership

Reports opens first and sits above Operations. Operations groups the inbox, its open queues and fleet exploration. Configuration contains detection rules. Queue links stay available in the collapsed sidebar. An incident link carries its originating inbox filters so related investigations can return to the same queue.

The demo keeps the previously saved responder when available and otherwise uses Maya Chen. It supplies the name for new incident activity and selects which personal shortcuts to display. The workspace stores these shortcuts with the existing view format. Older views without a responder remain shared. This separation is for convenience. The demo has no access controls.

Saved conclusions belong to the incident. Each edit records the revision it started from. A newer shared conclusion requires the author to review it before replacing it. The original evidence and prior conclusions remain available through the evidence trail and activity history.

### Shared incident details

Selecting a row opens the incident beside the queue. Checkboxes still control bulk selection. The activity icon on each row links directly to the investigation. **Investigate** in the sidebar goes to the same destination. **Incident details** in the investigator docks the same editor beside the current telemetry selection.

We tried three working layouts. The independent reviewer and implementer chose A’s docked editor because the queue and investigation remain usable. We kept B’s visible evidence and shared sidebar component. B required a separate edit step. C’s floating form covered row actions and pushed the incident title below the fields. All three kept bulk review separate.

The final sidebar shows editable properties immediately. The activity note starts collapsed and opens when a change is staged. Save and discard appear only for a draft. Posting a comment is independent. A successful save clears the submitted draft by key, so another incident’s draft survives. Notes prepared from selected observations or fleet evidence keep their separate draft keys.

We checked the docked editor in Chromium and WebKit at desktop widths of 1024, 1216 and 1440 pixels. Save and discard stayed visible at each width. The choice of layout reflects design judgment without a user study.

### Inbox controls

We compared four working desktop layouts with the same grouped queue and incident. All four used separate **Expand all** and **Collapse all** actions. Both are useful when only some groups are open. Checked incidents survive either action. Collapsing the last group hides the sidebar so its arrows always follow visible rows.

The independent reviewer preferred A for its compact toolbar. We used D as the base because its field labels remain visible after selection, its group actions stay with the queue, and metric incidents keep the original report under **Recorded evidence**. We took A’s live count and reset action, B’s placement over the queue and C’s narrower panel. Putting **Filters** before search keeps the preview readable without wrapping the status tabs as B did.

Rule reports previously inherited a monospace box even for ordinary sentences. They now use the reading font and retain line breaks. A divider separates Activity from evidence. The severity bars use two-pixel widths and gaps. Scaling the old bars produced unequal widths in screenshots. We checked equal widths in Chromium and WebKit at display scales of 100%, 125% and 200%.

### Dropdowns

Lists that grow with the workspace share the inbox picker. Each open picker owns its search text and clears it on close. This keeps simultaneous comment and reply drafts independent. Device search lives inside **Device scope**. Rule pickers also match rule IDs, and incident labels include both ID and title. Short, fixed lists such as status and severity use the standard workbench select.

Mentions lists the demo responders who can read and write comments. Assignment also offers agents, existing owners and an unassigned option.

### Discussions

We tried three discussion layouts with the same incident, rule and mentions. The independent reviewer and the implementer chose the compact timeline. It keeps recent operational updates visible and puts the rule version beside the author as they write. Narrow previews drop the timeline markers to leave more room for text.

The thread list contributed explicit thread status in Mentions and a way to fold earlier replies. Sorting open questions first pushed recent operational updates down, so Activity orders threads by their latest message alongside dated updates. In long threads we kept the opening and latest reply visible. A direct link expands any hidden reply. The third layout repeated **Link to comment** on every message. The comment header now groups the direct link and **Discuss on rule**. These actions appear on hover or keyboard focus and stay visible on the linked message. The narrow inbox sidebar uses icons with accessible names.

We checked all three builds with the same desktop browser fixture. The selected layout also passed a dark WebKit check for posting, reloading and opening a folded reply. These comparisons reflect design judgment without a user study.

An incident or rule owns each thread. A rule thread can also name a family version. Replies inherit the original target. Resolving a discussion leaves incident status and rule approval unchanged. A permalink identifies an individual message by its workspace revision at creation. Quotes in conclusions and examples copy the text and retain the link.

All writes still use the workspace revision for conflict detection. A discussion write carries forward the revision used to evaluate rule checks. This lets a reviewer keep a comparison open while another responder comments. The next change outside discussion expires that comparison.

## Earlier prototypes

Three Arena rounds produced eight browser prototypes. An independent judge scored each criterion from 1 to 5. The scores compare these proposals with one another. They are design judgments, without a user study or a measured comparison to commercial products.

| Round             | Criteria in score order                                        | A                 | B                 | C                 |
| ----------------- | -------------------------------------------------------------- | ----------------- | ----------------- | ----------------- |
| Inbox             | Hierarchy, scanning, filters, actions, narrow screens          | 4 / 5 / 4 / 5 / 4 | 4 / 4 / 5 / 3 / 2 | 5 / 4 / 4 / 3 / 1 |
| Handoff           | Evidence, editing, safe changes, phone access                  | 4 / 5 / 5 / 4     | 4 / 3 / 2 / 3     | 4 / 4 / 3 / 4     |
| Reports and rules | Comprehension, finding rules, accurate drilldowns, consistency | 4 / 4 / 4 / 4     | —                 | 4 / 4 / 2 / 4     |

The implementation follows the judge’s choice of A as the starting point in each round. The third round compared two proposals. The final shell uses the same workspace frame and monochrome theme as NYC Taxi.

## What carried over

- **Inbox.** All three proposals paired the queue with evidence. A left the most room for incidents. B contributed compact filters and C made ownership explicit. The preview can be switched off for column comparisons.
- **Handoff.** A kept evidence beside one staged edit. B made the saved activity easy to distinguish from the draft. C showed pending changes and named the affected tickets. We later folded this into triage. A single save keeps assignment and notes together. A two-reading comparison uses the actual opening observation. A continuous metric chart would require history the app lacks.
- **Reports and rules.** A kept the period and parent totals consistent across drilldowns. C contributed daily bars, device and version rankings, and clearer inherited conditions. Taxi inspired the grouped metric strip and filter surface. Search matches rule names, conditions, severity and automatic resolution, including ancestors.

## Verification

The incident browser suite exercises search, grouping, keyboard access, individual and bulk edits, conflicts, rule changes, chart inspection and report drilldowns. Desktop checks cover the full workspace and narrower windows, including browser storage across reloads. The shared shell was compared with the Taxi demo in light and dark mode.

## Rule workspace

We compared a guided document, a tabbed editor and a split view. The document gave authors space to test unsaved SQL while reading the definition. We kept the compact catalog, family navigation and side-by-side version comparisons. Submitting one telemetry sample still fits a dialog.

The first design put a threshold or log matcher beside the SQL. That assumed one simple implementation per rule. A production job can share computation across many rules, use arbitrary code and ship on its own schedule. The full-page editor now owns the event, reference and incident policy. Definition, Review, Pipeline, Incidents and Discussion each have a linkable view.

Publishing puts the approved version in the engineering queue. Pipeline shows the published contract and accepts a release report. Storing reports separately lets an engineer replace a job without reopening review, or continue running an earlier release while a newer definition awaits implementation. A manual report, a comparison on retained inputs and actual job health answer different questions. Only the first two are available here.
