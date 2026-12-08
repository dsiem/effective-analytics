import { searchSelect } from "./search-picker";
import type { H } from "@dsiem/workbench-ui";
import { icon } from "@dsiem/ui-controls";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import { telemetry } from "./domain";
import {
  investigationLink,
  M,
  type Model,
  type Msg,
  type Filters,
} from "./model";
import { recording } from "./recording";
import { minute, stamp, clock } from "./study";
import { field, menuField, options } from "./ui";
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
      h.div.class("ip-row").children(h.strong.children("Collector rollout")),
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

  return h.div.class("ip", "il").children(
    h.header.children(
      h.h1.children("Fleet explorer"),
      h.p.children(
        "Explore a recording or compare submitted telemetry across devices. For an incident investigation, start in the inbox.",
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
    h.div.class("il-grid").children(
      anchor !== null &&
        h.section
          .class("wb-card", "ip-stack")
          .children(h.h2.children("Sample recording"), preview()),
      h.section.class("wb-card", "ip-stack").children(
        h.h2.children("Submitted telemetry"),
        samples.length
          ? h.div.class("ip-stack").children(
              h.small.children(
                "Defaults to the hour ending at the latest submission. Times are UTC and the end is exclusive.",
              ),
              menuField(
                h,
                "Device (optional)",
                searchSelect(
                  h,
                  "Device (optional)",
                  f.device ?? "",
                  [["", "All devices"], ...options(devices)],
                  (device) => update({ device }),
                  { search: "devices" },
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
