import { searchSelect } from "./search-picker";
import { title, type Child, type H } from "@dsiem/workbench-ui";
import { icon } from "@dsiem/ui-controls";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import { metrics, sampleLimit, units, type Observation } from "./domain";
import { M, type Model, type Msg } from "./model";
import { openTickets } from "./tickets";
import { select, options, severityBadge } from "./ui";
import { context } from "./investigation-source";
import { timeline } from "./telemetry-chart";
import "./investigation.css";

const stamp = (at: number) =>
  new Date(at).toISOString().slice(0, 19).replace("T", " ");
const reading = (s: Observation["signal"]) =>
  s.kind === "log"
    ? s.line
    : s.metric +
      " " +
      s.previous +
      units[s.metric] +
      " → " +
      s.value +
      units[s.metric];
const tabs = ["Events", "By device", "By version"] as const;

export function investigation(h: H<Msg>, m: Model, observe: Msg) {
  const { events, ticket, scope, key, period, periods, zoomed } = context(m);
  const f = m.filters;
  const tab = tabs.find((t) => t === f.tab) ?? "Events";
  const opening =
    ticket &&
    events.find(
      (e) => e.at === ticket.created && e.incidentIds.includes(ticket.id),
    )?.observation.signal;
  const chart = f.chart ?? (opening?.kind === "metric" ? opening.metric : "");
  const change = (patch: Record<string, string>) =>
    M.Filter({ filters: { ...f, ...patch }, keepSelection: true });
  const filter = (patch: Record<string, string>) =>
    M.Filter({ filters: { ...f, tab: "Events", ...patch } });
  const reset = M.Filter({
    filters: ticket ? { incident: ticket.id, device: ticket.device } : {},
  });
  const unique = (items: string[]) =>
    options([...new Set(items.filter(Boolean))].sort());
  const outcome =
    m.investigation?.key === key ? m.investigation.outcome : undefined;
  const header = title(
    h,
    "Submitted observations",
    "Search retained submissions and inspect their SQL. Generated recording samples appear in the investigation.",
    [
      h.a
        .class("wb-btn wb-btn-outline")
        .attr(
          "href",
          "#telemetry?" +
            (f.returnTo ?? new URLSearchParams({ incident: ticket?.id ?? "" })),
        )
        .children(icon(h, "chevron-left"), "Back to investigation"),
      button(h, {
        label: h.span
          .class("iw-line")
          .children(icon(h, "plus"), "Submit telemetry"),
        onClick: observe,
        variant: "primary",
      }),
    ],
  );
  const controls = h.section
    .class("wb-card")
    .attr("aria-label", "Telemetry filters")
    .children(
      ticket &&
        h.div.class("it-anchor").children(
          severityBadge(h, ticket.severity),
          h.strong.children(ticket.id + " · " + ticket.title),
          h.span.children("Opened " + stamp(ticket.created) + " UTC"),
          button(h, {
            label: "Open incident",
            onClick: openTickets([ticket.id]),
          }),
          (scope.device || scope.version) &&
            button(h, {
              label: "Compare fleet",
              onClick: filter({ device: "", version: "", tab: "By device" }),
            }),
          h.a.attr("href", "#observations").children("Leave incident"),
        ),
      !ticket &&
        f.incident &&
        h.p
          .class("iw-error")
          .children("This incident is unavailable. Showing fleet telemetry."),
      h.div.class("iw-tools it-filters").children(
        h.label.class("iw-search").children(
          icon(h, "search"),
          h.input
            .class("wb-input")
            .attr("type", "search")
            .attr("aria-label", "Search telemetry")
            .attr("placeholder", "Search logs or metric names…")
            .value(scope.search)
            .on("input", (e) => filter({ search: e.value })),
        ),
        select(
          h,
          "Time window",
          zoomed ? "zoom" : period,
          [
            ...(zoomed ? [["zoom", "Selected interval"] as const] : []),
            ...periods,
            ["all", "All retained"],
          ],
          (v) => filter({ period: v, from: "", to: "" }),
        ),
        searchSelect(
          h,
          "Device",
          scope.device,
          [
            ["", "All devices"],
            ...unique([
              scope.device,
              ...events.map((e) => e.observation.device),
            ]),
          ],
          (device) => filter({ device }),
          { search: "devices" },
        ),
        searchSelect(
          h,
          "Software version",
          scope.version,
          [
            ["", "All versions"],
            ...unique([
              scope.version,
              ...events.map((e) => e.observation.version),
            ]),
          ],
          (version) => filter({ version }),
          { search: "versions" },
        ),
        select(
          h,
          "Signal",
          scope.signal,
          [["", "All signals"], ["Log", "Logs"], ...options(metrics)],
          (signal) => filter({ signal }),
        ),
        button(h, { label: "Reset", variant: "ghost", onClick: reset }),
      ),
      h.div.class("iw-tools it-range").children(
        events.length > 0 &&
          h.span.children(
            stamp(scope.start) + " – " + stamp(scope.end) + " UTC",
          ),
        zoomed &&
          button(h, {
            label: "Clear zoom",
            onClick: filter({ from: "", to: "" }),
          }),
        h.div.class("iw-spacer"),
        h.span.children(
          events.length +
            " observations retained · Limit " +
            sampleLimit.toLocaleString(),
        ),
      ),
    );
  const page = (...children: (Child<Msg> | false)[]) =>
    h.div.class("it-page").children(header, controls, ...children);
  if (outcome === undefined)
    return page(
      h.p
        .attr("role", "status")
        .children("Querying telemetry in browser PostgreSQL…"),
    );
  if (typeof outcome === "string")
    return page(
      h.div
        .class("iw-error")
        .attr("role", "alert")
        .children(
          "Telemetry query failed. " + outcome,
          " ",
          button(h, { label: "Retry", onClick: M.Retry() }),
        ),
    );
  const rows = outcome.indices.map((i) => events[i]!);
  const ids = new Set(rows.flatMap((e) => e.incidentIds));
  const selected = new Set(m.selected);
  const picked = outcome.indices.filter((i) => selected.has(String(i)));
  const evidenceNote = picked.length
    ? [
        "Telemetry evidence",
        ...picked.map((i) => {
          const { at, observation: o } = events[i]!;
          return (
            stamp(at) +
            " UTC · " +
            o.device +
            " · " +
            (o.version || "Unknown version") +
            " · " +
            reading(o.signal)
          );
        }),
        "#telemetry?" +
          new URLSearchParams({
            ...f,
            from: String(scope.start),
            to: String(scope.end),
            chart,
            tab: "Events",
          }),
      ].join("\n")
    : "";
  const activityNote =
    ticket &&
    picked.length > 0 &&
    button(h, {
      label: "Add activity note (" + picked.length + ")",
      variant: "primary",
      onClick: M.Open({
        modal: {
          kind: "triage",
          ids: [ticket.id],
          patch: {},
          source: "observations:" + ticket.id,
          generated: evidenceNote,
          note: evidenceNote,
        },
      }),
    });
  const plan = outcome.plans.find((p) => p.name === tab);
  const inspect =
    plan &&
    h.details
      .class("it-plan")
      .children(
        h.summary.children("Inspect query"),
        h.h3.children(tab + " · Browser PostgreSQL"),
        h.p.children(
          "The worker joins observations to device versions in this workspace snapshot. " +
            (tab === "Events"
              ? "Each index retrieves one retained observation and its incident links."
              : "Counts include each matching observation once."),
        ),
        h.pre.children(plan.details),
        h.h3.children("Generated SQL"),
        h.pre.children(plan.sql),
      );
  const groups = tab === "By device" ? outcome.devices : outcome.versions;
  const grouped = () =>
    h.div.class("it-groups").children(
      groups.map(({ name, count }) => {
        const content = [
          h.strong.children(name || "Unknown version"),
          h.span.class("it-track").children(
            h.span.style({
              width: (100 * count) / (groups[0]?.count || 1) + "%",
            }),
          ),
          h.span.children(String(count)),
        ];
        return name
          ? h.button
              .on(
                "click",
                filter(
                  tab === "By device" ? { device: name } : { version: name },
                ),
              )
              .children(content)
          : h.div.children(content);
      }),
    );
  return page(
    rows.length > 0 &&
      timeline(
        h,
        rows,
        scope.start,
        scope.end,
        ticket?.created,
        chart,
        (chart) => change({ chart }),
        (start, end) => filter({ from: String(start), to: String(end) }),
      ),
    h.section.class("wb-card it-results").children(
      h.div.class("iw-tools").children(
        h.div
          .class("wb-segments")
          .attr("role", "group")
          .attr("aria-label", "Results view")
          .children(
            tabs.map((choice) =>
              h.button
                .class("wb-segment")
                .attr("aria-pressed", tab === choice ? "true" : "false")
                .on("click", change({ tab: choice }))
                .children(choice),
            ),
          ),
        h.strong
          .attr("aria-live", "polite")
          .children(
            rows.length +
              " observation" +
              (rows.length === 1 ? "" : "s") +
              " · " +
              ids.size +
              " linked incident" +
              (ids.size === 1 ? "" : "s"),
          ),
        h.div.class("iw-spacer"),
        activityNote,
      ),
      ticket &&
        tab === "Events" &&
        rows.length > 0 &&
        !activityNote &&
        h.p
          .class("it-help")
          .children(
            "Select observations to include in an incident activity note.",
          ),
      inspect,
      !rows.length
        ? h.div.class("iw-empty").children(
            h.h2.children("No matching observations"),
            "Try another device or widen the time window. Older observations may have expired.",
            h.div.children(
              button(h, {
                label: "Show all retained telemetry",
                onClick: M.Filter({
                  filters: {
                    ...(ticket ? { incident: ticket.id } : {}),
                    period: "all",
                  },
                }),
              }),
            ),
          )
        : tab === "Events"
          ? evidence(h, m, outcome.indices, filter)
          : grouped(),
    ),
  );
}

function evidence(
  h: H<Msg>,
  m: Model,
  indices: readonly number[],
  filter: (patch: Record<string, string>) => Msg,
) {
  const { events, ticket } = context(m);
  const selected = new Set(m.selected);
  return h.div.class("iw-scroll").children(
    h.table.attr("aria-label", "Telemetry events").children(
      h.thead.children(
        h.tr.children(
          ticket && h.th.children("Select"),
          [
            "Time (UTC)",
            "Device",
            "Signal",
            "Observation",
            "Linked incidents",
          ].map((label) => h.th.children(label)),
        ),
      ),
      h.tbody.children(
        indices.slice(0, m.visibleEvents).map((i) => {
          const { at, observation: o, incidentIds } = events[i]!;
          const s = o.signal;
          const id = String(i);
          const checked = selected.has(id);
          const kind = s.kind === "log" ? "Log" : s.metric;
          return h.tr
            .key(id)
            .class(checked && "iw-selected")
            .children(
              ticket &&
                h.td.children(
                  h.input
                    .attr("type", "checkbox")
                    .attr(
                      "aria-label",
                      "Select " + stamp(at) + " " + o.device + " " + reading(s),
                    )
                    .checked(checked)
                    .on(
                      "change",
                      M.Select({
                        ids: checked
                          ? m.selected.filter((v) => v !== id)
                          : [...m.selected, id],
                      }),
                    ),
                ),
              h.td.children(
                h.time
                  .attr("title", new Date(at).toISOString())
                  .children(stamp(at).slice(11)),
                h.div.class("iw-meta").children(stamp(at).slice(0, 10)),
              ),
              h.td.children(
                h.button
                  .class("it-link")
                  .on("click", filter({ device: o.device }))
                  .children(o.device),
                h.div.class("iw-meta").children(o.version || "Unknown version"),
              ),
              h.td.children(h.span.class("it-signal", s.kind).children(kind)),
              h.td
                .class("it-reading")
                .children(
                  s.kind === "log"
                    ? s.line
                    : [
                        s.previous + units[s.metric] + " → ",
                        h.strong.children(s.value + units[s.metric]),
                      ],
                ),
              h.td.children(
                incidentIds.length
                  ? incidentIds.map((id) =>
                      button(h, {
                        label: id,
                        onClick: openTickets([id]),
                      }),
                    )
                  : "—",
              ),
            );
        }),
      ),
    ),
    indices.length > m.visibleEvents &&
      h.div.class("iw-tools").children(
        button(h, {
          label: "Show more events",
          onClick: M.MoreEvents(),
        }),
      ),
  );
}
