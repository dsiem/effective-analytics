# Incident Workbench

Use the same Effect UI workspace, theme, dialogs and charts as NYC Taxi Workbench to triage incidents across a fictional device fleet.

From the repository root, install the workspace dependencies with `corepack pnpm install`, then run `corepack pnpm dev:incidents`. Open the local URL printed by Vite.

## Start an investigation

![Choose an incident or explore fleet telemetry](../../.github/assets/incident-investigations.png)

**From an incident** opens a window around the ticket’s creation time. The device or affected group is already selected. Changing filters keeps evidence with that ticket. Use **All investigations** to choose a different incident, or **Explore this window separately** to keep the selection and start pinning to the fleet trail.

**Explore without an incident** opens the sample fleet recording or a window of submitted telemetry. The device is optional. Submissions default to the latest hour of available data. The first half supplies a baseline for the second half. Adjust either interval in the timeline. Fleet pins can populate a new incident report or a handoff for an existing ticket. Review and save the draft to change the inbox.

**Saved views** and **Reopen pinned evidence** on the Telemetry page return to earlier work.

## Investigate a latency spike

![Shared tracks, peer comparison and the earlier configuration change](../../.github/assets/incident-telemetry.png)

Open **Telemetry → From an incident → Request latency spike**, or choose **Investigate telemetry** on that ticket in the inbox. The sample case follows a collector rollout across 120 devices. Eight canaries show the symptom.

1. Drag across the timeline to change the focus, or use **Edit focus and baseline**. The slider reads all tracks at the same time. **Undo** restores the previous selection and leaves saved evidence intact.
2. In **Changes**, switch to **Most events** to see how routine traffic dominates. Return to **Investigative leads** and choose **Look 2 min earlier**. The focus stays fixed. Select **Connection pool configuration** to see eight earlier INFO events and the change from 32 to 8 connections.
3. Choose **Add Pool limit** and **Compare peers**. The dashed control line stays at 32. Inspect **Pool settings → Fields** to find the changed value within a recurring message.
4. In **Signal finder**, search for waiters, retries or upstream latency. Choose up to ten tracks. **Browse device series** lets you narrow the whole investigation to one device. The temperature track includes a sampling gap.
5. In **Test hypotheses**, run the three checks. Change to **Inspect unaffected** and rerun. The controls lack the latency spike, so the checks return insufficient evidence. The checks use deterministic comparisons. Timing alone cannot establish cause.
6. Pin readings, patterns, individual messages or check results. In **Evidence**, save an interpretation and draft an incident handoff. Pins keep the original values and filters across reloads. **Revisit** opens the same selection against current data. The ticket changes only when you save the handoff.

### Narrow an investigation

**Filters** changes the investigation, including the timeline and comparison group. Remove a chip to widen the scope. Hover over the chart to preview a sample. Select it to change the readings you can pin.

In **Changes**, choose one or more levels or open **Filter by field**. Include several values of one field to match any of them. Add another field to require both conditions. Exclude a value to hide it. Select a field on an example message to filter directly. Counts cover the baseline, focus and preceding context. The picker ignores its own field when counting alternatives.

Try `level:info "pool configuration" -restored` after looking two minutes earlier. Search also supports `device:`, `version:` and `pattern:`. The **Matching logs** track follows the filters alongside total volume. Pattern rates count matching records, weighted by the number of events each represents. **Surrounding** deliberately shows nearby messages regardless of filters.

**Saved views** stores a named investigation or inbox queue in the workspace. Reopening runs the saved filters against current data. Investigation views retain the incident and absolute time window. Anyone sharing the local API can use or remove a view. Static Pages stores views in the current browser.

### What the example measures

The [recording](recording.ts) augments the seeded rollout with 86 metric families across 120 devices, or 10,320 device series. It generates series on demand. Ten-second log buckets hold integer counts and representative messages. The full window represents more than 20 million events. Counts use bucket start times, including the start of each interval and excluding its end. Charts show sample means in each metric’s own units.

Device, version and time selections apply across views. Log filters leave metric readings and hypothesis checks unchanged. The inspector explains the ranking, compares per-device rates and distinguishes generated examples from retained submissions. Suggestions use the scenario’s known subsystems. The example runs locally without a live agent or telemetry service.

**Submitted observations** opens the individual records behind rule matching. It carries the time range, version and any single-device filter. Generated cohorts and aggregates stay in the investigation. **Inspect query** shows the bindings, parameters and PostgreSQL for this separate view. The [query worker](telemetry.worker.ts) runs three Effect plans against one workspace snapshot in embedded PostgreSQL.

The workspace retains up to 2,000 observations, including signals that match no rule. Rule matching still uses its own short window. Existing workspaces keep their tickets and start with whatever recent observations remain. To try the full sample without overwriting local work, start the dev server with a new file, for example `INCIDENT_FILE=.incidents-rollout.json corepack pnpm dev:incidents`. For the static demo, use a fresh browser profile.

## Follow one restart

In **Rules → App restart**, compare the total with **Subrule matches**. A parent includes every descendant. **This rule only** counts incidents that matched the parent without a more specific classification. The dashboard ranks root rules so a restart contributes once. Counts use the current classification and resolution, grouped by the day the incident opened in UTC.

Try the following in **Rules → Submit telemetry**. Select **Log**, use the same device each time and submit these lines within ten minutes.

| Log line                | Effect on the incident                                                                |
| ----------------------- | ------------------------------------------------------------------------------------- |
| `app restarted`         | Opens a restart ticket.                                                               |
| `configuration changed` | Reclassifies it as a planned restart and resolves it as **Expected behavior**.        |
| `security alert`        | Reopens the same ticket as **Critical**. Its activity retains the earlier resolution. |

Context can also arrive before the restart. Each matching root opens its own incident. A subrule requires every ancestor condition and can match the same observation or another observation on the same device within ten minutes either side of the root. Time is measured at submission. Pausing an ancestor disables the branch. Among matching leaves, higher severity wins, then greater depth, then rule ID. Use **Add subrule** to add another condition. A rule keeps its parent so existing counts stay in the same family.

Manual status or severity changes protect work in progress from automatic closure or a downgrade. A higher-severity match that needs action can still reopen a manually closed incident. Activity keeps the previous resolution.

Metric rules compare CPU or memory percentages and latency in milliseconds. Relative changes compare the current value with the supplied previous reading. A zero baseline cannot establish a relative change. Log matching searches for literal text without regard to case.

## Triage and handoff

The inbox starts with open incidents. Try `owner:unassigned -severity:low` or `owner:"Sam Patel"`. **Filters** adds source, severity, assignee, time, resolution, device and version controls. Clear filters to include closed tickets. Search report text, device IDs, versions, rule names and activity notes. Use the checkboxes to assign or update several tickets together. Choose **Resolved** to record why work ended. Reopening clears the current resolution and keeps the history. Select a resolution, device or version in a report to see the underlying tickets.

**Report incident** accepts free text. Leave the title blank to use the first line. Open a ticket to read the triggering evidence, assign a person or agent, and record a handoff. The example uses a sample roster. Assigning an agent puts work in its queue. An external worker must read and act on it.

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

See [changes.ts](changes.ts) for the request schema and [domain.ts](domain.ts) for the matching and triage logic. Live collectors and automated investigations are outside this example.
