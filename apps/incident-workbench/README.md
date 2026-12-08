# Incident Workbench

Use the same Effect UI workspace, theme, dialogs and charts as NYC Taxi Workbench to triage incidents across a fictional device fleet.

From the repository root, install the workspace dependencies with `corepack pnpm install`, then run `corepack pnpm dev:incidents`. Open the local URL printed by Vite.

## Investigate a latency spike

![Latency readings around the incident, with the triggering observation selected for handoff](../../.github/assets/incident-telemetry.png)

1. In a fresh inbox, open the newest **Request latency spike** on `edge-fra-02` and choose **Investigate telemetry**. The chart opens ten minutes either side of the ticket. Latency rises from 221 to 743 ms. The red line marks the opening time.
2. Read the nearby logs. The canary switched to collector v2, timed out and switched back. Latency then fell to 224 ms. Select a point to narrow the interval or **Clear zoom** to return.
3. Choose **Compare fleet**. The other five devices stayed near their baselines. **By device** and **By version** count observations. Select a group to see its events.
4. Open **Inspect query** to see the workspace revision, logical relations, physical tables, parameters and generated PostgreSQL for the selected view.
5. Return to the canary's events. Select the spike and rollback log, choose **Add to handoff**, edit the note and save. Activity keeps the readings and a link that runs the same time window against the current workspace.

Open **Telemetry** directly to explore the latest hour of recorded data. Search matches literal text in logs and metric names, ignoring case. The URL keeps the filters and chart choice. Ticket links identify observations that opened or reclassified incidents. Nearby events can provide context without changing a ticket.

### Where queries run

[Telemetry queries](telemetry-query.ts) join logical events to device and version records. Providers apply the scope before aggregation. An Effect Layer supplies the read-only compute target that plans the three reports. A browser worker runs those plans in embedded PostgreSQL on both the local API and static Pages builds. Each run loads one workspace snapshot and reads all three results in a single transaction. The event query returns indices into that snapshot so one observation linked to several tickets still counts once.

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

The inbox starts with open incidents. Clear filters to include closed tickets. Search report text, device IDs, versions, rule names and activity notes. Use the checkboxes to assign or update several tickets together. Choose **Resolved** to record why work ended. Reopening clears the current resolution and keeps the history. Select a resolution, device or version in a report to see the underlying tickets.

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
