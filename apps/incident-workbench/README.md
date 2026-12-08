# Incident Workbench

Triage incidents across a fictional device fleet, compare telemetry, and share findings when assigning work.

Incident Workbench supports desktop browsers only.

From the repository root, install the workspace dependencies with `corepack pnpm install`, then run `corepack pnpm dev:incidents`. Open the local URL printed by Vite.

## Start an investigation

![Incident inbox with the priority queue and selected incident](../../.github/assets/incident-investigations.png)

The app opens on **Reports**. Select a chart or count to inspect the matching incidents, or open **Inbox** under **Operations**. The Incidents logo returns to Reports.

**Assigned to me** lists your open incidents. **Assign to me** claims an unassigned open incident from its details or investigation. The demo uses Maya Chen unless this browser previously saved another responder. Activity records that name on reports, triage changes and conclusions.

**Needs attention** sorts open incidents by severity, then puts unassigned and new incidents first within each severity. Select a row to open **Incident details** beside the queue. Checkboxes select incidents for bulk updates independently. Choose **Investigate** in the sidebar to explore telemetry, or use the investigation shortcut on a row to go there directly.

Select a group heading to collapse or expand its rows. **Expand all** and **Collapse all** apply to every group in the current results. Collapsed groups retain checked incidents and show how many remain selected. The sidebar arrows skip collapsed rows.

Open a long dropdown and type to narrow the list. In **Filters → Device scope**, search by device name. Rule pickers match names and IDs, including the inbox **All sources** filter. **Add to existing incident** matches incident titles and IDs. Use the arrow keys to highlight a result, Enter to select it or Escape to keep the current selection.

The incident workspace keeps the owner picker in its header. Claiming or clearing an incident there saves immediately. Choosing another responder or agent opens the details sidebar for review. Select **Inbox** in the breadcrumb to restore the queue. The opening reading stays fixed as you change the selected devices, metric and focus interval. **Activity** shows saved updates. Open **Incident details** to review the report, comment or update the incident without leaving the investigation.

![A staged resolution beside the incident timeline](../../.github/assets/incident-details.png)

**Related incidents** lists up to five matches and explains each one. An incident qualifies if it shares a device or rule, or if it has the same software version and opened within an hour. Follow a match and select **Inbox** in the breadcrumb to return to the original queue.

**Investigation conclusion** records the likely cause, supporting and contradictory observations, recovery and open questions. An unfinished draft stays in the current tab. **Save conclusion** updates the shared incident and its activity. An assignment summary includes the saved conclusion, even without pinned evidence. If someone else changes it, review their version before keeping or discarding your draft.

**Fleet explorer** starts a separate investigation from a recording or submitted telemetry. From an incident, **Data sources → Explore this window separately** carries the current selection into fleet exploration. Fleet pins can populate a new incident report or an activity note on an existing ticket. Select the sources together and review the draft before saving.

The timeline starts with the metric that triggered the ticket when available. Other tickets use the opening time as a reference. Open the matching log or read the report, then choose a metric under **Filters → Starting symptom** if one would help. When there are too few baseline readings, inspect individual submissions for gaps.

## Discuss an incident or rule

![Activity showing an open discussion, two earlier replies and a resolved thread](../../.github/assets/incident-discussion.png)

Open **Activity** in an incident or its details sidebar. Post a comment, reply in a thread, or switch between **Comments** and **Updates**. You can discuss a resolved incident without reopening it. Resolving a thread closes replies until someone reopens the thread. In longer threads, expand the earlier replies between the opening comment and the latest response. Hover over a comment or tab to its chain icon to get a direct link. Opening the link reveals and highlights the message.

- Choose **Reference pinned evidence** when the incident has pins. You can also paste a workbench link starting with `#`.
- Under **Investigation conclusion**, choose **Quote an incident comment** to cite a message in a specific field.
- Hover over a comment or focus its actions and choose **Discuss on rule** beside the chain icon. In the inbox sidebar, use the speech bubble. If the incident has no linked rule, choose one and select **Open draft**. Review the quoted comment and its link before posting. To carry comments into a test case, choose **Evidence → Draft a detection rule → Include incident comments**. Select the observations to label separately.
- In **Detection rules → Discussion**, choose the entire rule or a specific family version. Comments stay visible across versions. A comment leaves publication, review decisions and the current comparison unchanged.

![Searchable responder picker in Mentions](../../.github/assets/incident-mentions.png)

Type `@` and choose a responder. **Mentions** shows messages addressed to the selected demo responder. Open **Demo responder** and type part of a name to switch responders. Press Enter to choose the highlighted person or Escape to cancel. Mark mentions read or unread, or select **All comments** to search across incidents and rules. Changing responder also changes the name used for new activity and the personal queues and views you see.

Mentions stay inside the workbench. The local server shares comments with other browsers using the same workspace. On static Pages, links and mentions work within the browser profile that holds the data. Demo names have no authentication. Post a draft before reloading the page.

## Investigate a latency spike

![Latency against baseline and aligned signal tracks](../../.github/assets/incident-telemetry.png)

Open **Request latency spike** in the inbox. The example follows a collector rollout across 120 devices. Eight canaries show the symptom. The investigation views share the same devices, time intervals and selected signals.

1. **Timeline** shows the mean latency in focus and its change from baseline. Drag to narrow the focus or open **Filters** to edit the intervals. Move the slider to inspect all signals at one time. **Choose signals** lets you search up to 10,320 device series and plot up to ten signals. **Undo** restores the previous selection and keeps pins.
2. **Log changes** ranks patterns around the symptom. Try **Most events** to see how routine traffic dominates. Return to **Investigative leads** and choose **Look 2 min earlier**. The focus stays fixed. Open **Connection pool configuration** to see eight earlier INFO events and the change from 32 to 8 connections. **Locate on timeline** moves the cursor to the first example. **Add Pool limit** also plots that signal. Enable **Compare peers** to see the dashed control line stay at 32.
3. **Compare & test** shows baseline and focus means, relative change and readings from other devices. A missing or nonpositive baseline has no percentage change. Pin the comparison or run a check when its signals are available. Choose **Inspect unaffected** and rerun. The controls lack the latency spike, so the checks return insufficient evidence. Timing alone cannot establish cause.
4. **Evidence** keeps readings, patterns, individual messages, comparisons and check results. **Revisit** opens the original selection against current data. The pin retains its original values and filters.
5. In **Evidence**, select the pins you want to share. Choose another assignee and select **Include investigation summary** to append the opening report, saved conclusion and selected pins to your activity note. Edit the text or add next steps. **Save changes** records the assignment and note together. You can also assign without a summary.

### Reconstruct the order of events

The event sequence beside the chart highlights changes relative to opening. Choose **View sequence** for recorded UTC times and the full list. The sequence includes the focus and up to two minutes of earlier activity, or more if you selected a longer lookback. It shows the first matches for up to twelve log patterns missing from the filtered baseline, the opening time when in range, and rises in the selected signals and reference metric. Select a log to read the messages. Select a rise or the ticket opening to move the chart cursor. **Pin sequence** saves the displayed chronology.

A rise requires two or more sampled ten-second intervals in a baseline that ends before or at the start of focus. The first subsequent mean above both the baseline peak and 125% of the baseline mean marks the rise. Missing observations can hide earlier changes. Events in the same interval may have happened in either order.

### Narrow an investigation

**Filters** changes the investigation, including the timeline and comparison group. Remove a chip to widen the scope. Hover over the chart to preview a sample. Select it to change the readings you can pin.

In **Log changes**, choose one or more levels or open **Filter by field**. Include several values of one field to match any of them. Add another field to require both conditions. Exclude a value to hide it. Select a field on an example message to filter directly. Counts cover the baseline, focus and preceding context. The picker ignores its own field when counting alternatives.

Try `level:info "pool configuration" -restored` after looking two minutes earlier. Search also supports `device:`, `version:` and `pattern:`. The **Matching logs** track follows the filters alongside total volume. Pattern rates count matching records, weighted by the number of events each represents. **Surrounding** deliberately shows nearby messages regardless of filters.

Choose **Pin view** to name a filtered queue or investigation. Open it from **Pinned views** to run the same filters against current data. Choose **Unpin view** there to remove the shortcut. You can also bookmark the URL.

The workspace stores pins by responder. Earlier shared views remain visible to everyone.

### What the example measures

The [recording](recording.ts) augments the seeded rollout with 86 metric families across 120 devices, or 10,320 device series. It generates series on demand. Ten-second log buckets hold integer counts and representative messages. The full window represents more than 20 million events. Counts use bucket start times, including the start of each interval and excluding its end. Charts show sample means in each metric’s own units.

Device, version and time selections apply across views. Log filters leave metric readings and hypothesis checks unchanged. The inspector explains the ranking, compares per-device rates and distinguishes generated examples from retained submissions. Suggestions use the scenario’s known subsystems. The example runs locally without a live agent or telemetry service.

**Data sources → Submitted observations** opens the individual records behind rule matching. It carries the time range, version and any single-device filter. Generated cohorts and aggregates stay in the investigation. **Inspect query** shows the bindings, parameters and PostgreSQL for this separate view. The [query worker](telemetry.worker.ts) runs three Effect plans against one workspace snapshot in embedded PostgreSQL.

The workspace retains up to 2,000 observations, including signals that match no rule. Rule matching still uses its own short window. Existing workspaces keep their tickets and start with whatever recent observations remain. To try the full sample without overwriting local work, start the dev server with a new file, for example `INCIDENT_FILE=.incidents-rollout.json corepack pnpm dev:incidents`. For the static demo, use a fresh browser profile.

## Develop a detection rule

From an investigation, open **Evidence → Draft a detection rule**. Start a new rule or add the saved conclusion and selected pins to an existing one. Label submitted observations that should match and ones that should be excluded. Save the draft, then open the example in **Review** and choose **Replay example**. The captured rows survive changes to the telemetry history.

In **Detection rules → New rule**, describe an event or sequence. Add reference SQL and use **Test draft** to find examples. Save a version and review the family. Publication makes the definition available to engineering.

In **Pipeline**, download the test snapshot, [check an external job](PIPELINE.md), import the result and record which release implements the published version. The engineer owns the code and deployment. See [How rule versions work](RULES.md) for a sequence query, review history and replay limits.

## Follow one restart

In **Detection rules → App restart → Incidents**, compare the total with **Subrule matches**. A parent includes every descendant. **This rule only** counts incidents that matched the parent without a more specific classification. The Reports page ranks root rules so a restart contributes once. Counts use the current classification and resolution, grouped by the day the incident opened in UTC.

Try the following in **Detection rules → Submit telemetry**. Select **Log**, use the same device each time and submit these lines within ten minutes.

| Log line                | Effect on the incident                                                                |
| ----------------------- | ------------------------------------------------------------------------------------- |
| `app restarted`         | Opens a restart ticket.                                                               |
| `configuration changed` | Reclassifies it as a planned restart and resolves it as **Expected behavior**.        |
| `security alert`        | Reopens the same ticket as **Critical**. Its activity retains the earlier resolution. |

Context can also arrive before the restart. Each matching root opens its own incident. A subrule requires every ancestor condition and can match the same observation or another observation on the same device within ten minutes either side of the root. Time is measured at submission. Pausing an ancestor disables the branch. Among matching leaves, higher severity wins, then greater depth, then rule ID. These matchers are fixed examples in the local demo. **Add subrule** creates a definition for external implementation. A rule keeps its parent so existing counts stay in the same family.

Manual status or severity changes protect work in progress from automatic closure or a downgrade. A higher-severity match that needs action can still reopen a manually closed incident. Activity keeps the previous resolution.

Metric rules compare CPU or memory percentages and latency in milliseconds. Relative changes compare the current value with the supplied previous reading. A zero baseline cannot establish a relative change. Log matching searches for literal text without regard to case.

## Triage and assignment

The inbox starts with open incidents. Choose **All** to include closed tickets. Open **Filters** beside search to narrow the queue by severity, assignee, source or resolution. The matching count updates as you choose. **Reset** clears those four fields and keeps your search. Press Escape to close an open picker and again to close Filters. Status counts follow your search and filters. The sidebar shortcuts always start a fresh queue across the fleet. Search report text, device IDs, versions, rule names and activity notes.

Select a row to read the report and activity. Selecting a row also reopens a hidden sidebar. Use the arrows to move between incidents. Changes to status, severity and assignment in the sidebar stay in a draft until you choose **Save changes**. Resolving an incident reveals the resolution field. A comment posts separately from these changes.

**Triggering evidence** keeps the original line breaks and links. The divider below it marks the start of **Activity**, where you can show all entries, comments or updates. For new metric incidents, the sidebar compares the opening reading with the previous reading. Expand **Recorded evidence** for the original text. Older tickets without structured readings show the text directly.

Reopen **Incident details** to resume a draft. Drafts, unsaved interpretations and pin selections survive reloads in the same tab. If you have notes from the previous handoff panel, look for **Insert previous draft notes** in triage or the report form.

Use the checkboxes to assign or update several tickets together. Review the selected incidents and pending changes before saving. Choose **Resolved** to record why work ended. Reopening clears the current resolution and keeps the history. Select a resolution, device or version in a report to see the underlying tickets.

**Report incident** accepts free text. Leave the title blank to use the first line. Open a ticket to read the triggering evidence, assign a person or agent, and add an activity note. The example uses a sample roster. Assigning an agent puts work in its queue. An external worker must read and act on it.

## Connect a local worker

The development server stores the workspace in the ignored `.incidents.json` in this app directory. Set `INCIDENT_FILE` to use another file. Use one server per file. This unauthenticated example accepts loopback requests and is intended for synthetic data. The static Pages build stores changes in the current browser and has no worker API.

Read `GET /api/incidents` for the revision, rules, recent matching context, retained samples and tickets. Send a change with that revision to `POST /api/incidents`. A stale write returns HTTP 409. Fetch the latest state and review it before retrying. Open views refresh every five seconds. An open editor keeps its draft if a save conflicts.

For example, run this with Node, substituting the URL printed by Vite. It claims the first open assignment for Diagnostics Agent that has yet to enter investigation.

```js
const url = "http://localhost:5173/api/incidents";
const { revision, workspace } = await (await fetch(url)).json();
const ticket = workspace.incidents.find(
  (i) =>
    i.owner === "Diagnostics Agent" && ["New", "Triaged"].includes(i.status),
);
if (ticket) {
  const change = {
    kind: "triage",
    ids: [ticket.id],
    patch: { status: "Investigating" },
    note: "Diagnostics Agent picked up this report.",
  };
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ revision, change }),
  });
  if (!response.ok) throw Error(await response.text());
}
```

A worker can close an assignment with `patch: { resolution: "Fixed" }`. To send telemetry, use the following change in the same request envelope.

```json
{
  "kind": "observe",
  "observation": {
    "device": "edge-17",
    "version": "4.8.2",
    "signal": { "kind": "log", "line": "app restarted" }
  }
}
```

### Receive an external detection

An external job can send its final classification to the same local API. Use synthetic data. The job owns matching, grouping and deployment. The workbench trusts the reported job revision and evidence. Receiving a detection leaves release reports, checker results and retained telemetry unchanged.

Send this change inside `{ revision, change }`. Replace `occurredAt` with the opening time in Unix milliseconds. The inbox uses that time for reporting. Activity records when the workbench received the detection.

```json
{
  "kind": "detection",
  "detection": {
    "pipeline": "fleet-restarts",
    "sourceId": "edge-17/restart/428",
    "jobRevision": "build-91",
    "ruleId": "restart",
    "familyVersion": 1,
    "occurredAt": 1796727600000,
    "device": "edge-17",
    "version": "4.8.2",
    "evidence": "The device logged app restarted. See fleet run 428."
  }
}
```

Choose a rule with reference SQL in a published family version. Older publications are valid. The selected version supplies the title, severity and automatic resolution. A current pause on the rule or an ancestor blocks new tickets. Open incident details to inspect its source and evidence.

Use one stable `sourceId` per detection within a pipeline, including across job upgrades. Snapshot row numbers expire with the export. An identical retry with the current workspace revision returns the unchanged workspace, even after triage or a pause. After HTTP 409, fetch the current revision before retrying. Reusing the same key with changed fields returns HTTP 400 and identifies the original ticket.

To add evidence or correct an earlier report, send a separate change. Each update adds a dated entry to **Activity** and preserves the opening evidence, rule version and triage decisions.

```json
{
  "kind": "detectionEvidence",
  "pipeline": "fleet-restarts",
  "sourceId": "edge-17/restart/428",
  "updateId": "recovery-1",
  "evidence": "The device resumed reporting five minutes later."
}
```

Keep the same `updateId` when retrying an update. An identical retry changes nothing. Reusing that ID with different evidence on the same detection returns HTTP 400. Use a fresh update ID for each correction.

See [changes.ts](changes.ts) for the request schema, [intake.ts](intake.ts) for external detections and [domain.ts](domain.ts) for local matching and triage. Live collectors and automated investigations are outside this example.
