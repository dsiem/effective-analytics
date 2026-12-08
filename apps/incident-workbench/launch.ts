import type { H } from "@dsiem/workbench-ui";
import { icon } from "@dsiem/ui-controls";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import { telemetry } from "./domain";
import {
  investigationLink,
  incidentLink,
  M,
  type Model,
  type Msg,
  type Filters,
} from "./model";
import { recording } from "./recording";
import { minute, stamp, clock } from "./study";
import { field, select, options, severityBadge } from "./ui";
import "./launch.css";

const iso = (at: number) =>
  Number.isFinite(at) ? new Date(at).toISOString().slice(0, 19) : "";
const count = (n: number) => n.toLocaleString("en");

export function launch(h: H<Msg>, m: Model, observe: Msg) {
  const w = m.snapshot.workspace,
    f = m.filters,
    data = recording(w),
    samples = telemetry(w);
  const update = (patch: Filters) =>
    M.Filter({ filters: { ...f, start: "1", ...patch } });
  const saved = (w.views ?? []).filter((v) => v.page === "telemetry");
  const query = (f.find ?? "").toLowerCase().trim();
  const incidents = w.incidents
    .filter((i) =>
      [i.id, i.title, i.device, i.owner, i.status]
        .join(" ")
        .toLowerCase()
        .includes(query),
    )
    .sort((a, b) => b.created - a.created);
  const devices = [
    ...new Set(samples.map((e) => e.observation.device).filter(Boolean)),
  ].sort();
  const rows = samples.filter(
    (e) => !f.device || e.observation.device === f.device,
  );
  const latest = rows.at(-1)?.at ?? m.now;
  const end = f.until
    ? Date.parse(f.until + "Z")
    : Math.floor(latest / 1000) * 1000 + 1000;
  const start = f.since ? Date.parse(f.since + "Z") : end - 60 * minute;
  const valid =
    Number.isFinite(start) && start >= 0 && Number.isFinite(end) && end > start;
  const matching = rows.filter((e) => e.at >= start && e.at < end).length;
  const link = (label: string, filters: Filters, primary = false) =>
    h.a
      .class(
        "wb-btn",
        primary ? "wb-btn-primary" : "wb-btn-outline",
        "wb-btn-default",
      )
      .attr("href", investigationLink(filters))
      .children(label, icon(h, "arrow-up-right"));
  const dateField = (label: string, key: "since" | "until", at: number) =>
    field(
      h,
      label,
      h.input
        .class("wb-input")
        .attrs({ type: "datetime-local", step: "1" })
        .value(f[key] || iso(at))
        .on("change", (e) =>
          update({
            since: f.since || iso(start),
            until: f.until || iso(end),
            [key]: e.value,
          }),
        ),
    );
  const anchor = data.anchor;
  const preview = () => {
    if (anchor === null) return;
    const start = anchor - 10 * minute,
      end = anchor + 5 * minute;
    const fleetDevices = new Set([
      ...data.devices.map((d) => d.device),
      ...samples
        .filter((e) => e.at >= start && e.at < end)
        .map((e) => e.observation.device),
    ]);
    const bars = Array<number>(90).fill(0);
    let events = 0;
    for (const l of data.logs)
      if (l.at >= start && l.at < end) {
        events += l.count;
        if (l.level !== "ERROR") continue;
        const i = Math.floor((l.at - start) / 10000);
        bars[i] = bars[i]! + l.count;
      }
    const peak = Math.max(1, ...bars);
    return h.div.class("il-recording").children(
      h.div
        .class("ip-row")
        .children(
          h.strong.children("Collector rollout"),
          h.span.class("ip-tag").children("Sample recording"),
        ),
      h.small.children(
        fleetDevices.size +
          " devices · " +
          data.signals.length +
          " metrics · " +
          count(events) +
          " log events",
      ),
      h.div
        .class("il-chart-title")
        .children(
          h.strong.children("Errors"),
          h.small.children(count(peak) + " peak / 10 s"),
        ),
      h.div
        .class("il-bars")
        .attr("aria-label", "Errors per ten seconds")
        .children(
          bars.map((n, i) =>
            h.span
              .attr(
                "title",
                clock(start + i * 10000) + " UTC · " + count(n) + " errors",
              )
              .style({ height: (100 * n) / peak + "%" }),
          ),
        ),
      h.small.children(stamp(start) + " – " + clock(end) + " UTC"),
      link(
        "Explore fleet recording",
        { incident: "", source: "recording", center: String(anchor) },
        true,
      ),
    );
  };
  const fleet = f.entry === "fleet";
  return h.div.class("ip", "il").children(
    h.header.children(
      h.h1.children("Telemetry investigations"),
      h.p.children(
        "Start from an incident or explore a time window across the fleet.",
      ),
    ),
    saved.length > 0 &&
      h.div.class("ip-row", "il-saved").children(
        h.strong.children("Saved views"),
        saved.map((v) =>
          h.a.attr("href", investigationLink(v.filters)).children(v.name),
        ),
      ),
    (w.pins ?? []).length > 0 &&
      h.details.class("il-recent").children(
        h.summary.children("Reopen pinned evidence · " + w.pins?.length),
        (w.pins ?? []).map((p) =>
          h.a
            .attr(
              "href",
              investigationLink({
                ...p.filters,
                pin: String(p.id),
                lens: "evidence",
              }),
            )
            .children((p.incident || "Fleet") + " · " + p.title),
        ),
      ),
    h.div.class("wb-segments", "il-switch").children(
      ["From incident", "Explore fleet"].map((label, i) =>
        h.button
          .class("wb-segment")
          .attr("aria-pressed", fleet === (i === 1) ? "true" : "false")
          .on("click", update({ entry: i ? "fleet" : "incident" }))
          .children(label),
      ),
    ),
    h.div.class("il-grid", fleet && "il-fleet").children(
      h.section.class("wb-card", "ip-stack").children(
        h.h2.children(icon(h, "activity"), "From an incident"),
        h.p.children(
          "Open the incident window with its device or affected group selected. Pinned evidence stays with that incident.",
        ),
        h.input
          .class("wb-input", "ip-search")
          .attrs({
            type: "search",
            "aria-label": "Find an incident",
            placeholder: "Incident, device, owner or status",
          })
          .value(f.find ?? "")
          .on("input", (e) => update({ find: e.value })),
        h.div
          .class("il-list")
          .children(
            incidents.length
              ? incidents.map((i) =>
                  h.a
                    .attr("href", incidentLink(i.id))
                    .children(
                      h.div.children(
                        h.strong.children(i.title),
                        h.small.children(
                          [i.id, i.device, i.status]
                            .filter(Boolean)
                            .join(" · "),
                        ),
                        h.small.children(stamp(i.created) + " UTC"),
                      ),
                      severityBadge(h, i.severity),
                      icon(h, "chevron-right"),
                    ),
                )
              : "No matching incidents.",
          ),
        h.a
          .class("wb-btn wb-btn-outline")
          .attr("href", "#inbox")
          .children("Open incident inbox", icon(h, "arrow-up-right")),
      ),
      h.section.class("wb-card", "ip-stack").children(
        h.h2.children(icon(h, "search"), "Explore without an incident"),
        h.p.children(
          "A device is optional. Compare the second half of a window with the first, then narrow the scope. Pins go to the fleet evidence trail.",
        ),
        preview(),
        h.h3.children("Submitted telemetry"),
        samples.length
          ? h.div.class("ip-stack").children(
              h.small.children(
                "Defaults to the hour ending at the latest submission. Times are UTC and the end is exclusive.",
              ),
              field(
                h,
                "Device (optional)",
                select(
                  h,
                  "Device (optional)",
                  f.device ?? "",
                  [["", "All devices"], ...options(devices)],
                  (device) => update({ device }),
                ),
              ),
              h.div
                .class("il-dates")
                .children(
                  dateField("Start · UTC", "since", start),
                  dateField("End · UTC", "until", end),
                ),
              h.div.class("ip-row").children(
                valid &&
                  matching > 0 &&
                  link(
                    "Explore submissions",
                    {
                      incident: "",
                      source: "records",
                      windowStart: String(start),
                      windowEnd: String(end),
                      device: f.device ?? "",
                    },
                    anchor === null,
                  ),
                h.small
                  .attr("role", "status")
                  .children(
                    !valid
                      ? "Choose an end after the start."
                      : matching
                        ? count(matching) + " submissions"
                        : "No submissions in this window. Change the dates or device.",
                  ),
                (f.since || f.until) &&
                  button(h, {
                    label: "Latest hour",
                    onClick: update({ since: "", until: "" }),
                  }),
              ),
            )
          : h.p.children("No submissions yet."),
        h.div.children(
          button(h, {
            label: "Submit telemetry",
            onClick: observe,
          }),
        ),
      ),
    ),
  );
}
