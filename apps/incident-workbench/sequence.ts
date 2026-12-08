import type { H } from "@dsiem/workbench-ui";
import { icon } from "@dsiem/ui-controls";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import { openTickets } from "./tickets";
import type { Msg } from "./model";
import { logFilters } from "./log-filters";
import {
  clock,
  minute,
  rise,
  stamp,
  stats,
  within,
  type Actions,
  type Investigation,
} from "./study";

type Event = { kind: "log" | "rise" | "incident"; at: number; name: string };

export function eventSequence(s: Investigation) {
  const start = Math.min(s.contextFrom, Math.max(s.start, s.from - 2 * minute));
  const filters = logFilters(s.filters);
  const baseline = new Set<string>();
  const first = new Map<string, number>();
  for (const log of s.logs) {
    if (!filters.matches(log)) continue;
    if (within(log.at, s.baselineFrom, s.baselineTo)) baseline.add(log.pattern);
    if (within(log.at, start, s.to))
      first.set(
        log.pattern,
        Math.min(first.get(log.pattern) ?? Infinity, log.at),
      );
  }
  const logs = Array.from(first, ([name, at]) => ({ name, at }))
    .filter(({ name }) => !baseline.has(name))
    .sort((a, b) => a.at - b.at || a.name.localeCompare(b.name));
  const events: Event[] = logs
    .slice(0, 12)
    .map((log) => ({ ...log, kind: "log" }));
  if (s.opened !== undefined && within(s.opened, start, s.to))
    events.push({ kind: "incident", at: s.opened, name: "Incident opened" });
  for (const name of new Set([s.anchor, ...s.tracks])) {
    const at = name === s.anchor ? s.onset : rise(s.readings, name, s);
    if (at !== undefined && within(at, start, s.to))
      events.push({ kind: "rise", at, name });
  }
  events.sort((a, b) => a.at - b.at);
  const openingLog = events.find((e) => e.kind === "log" && e.at === s.opened);
  const onset = events.find((e) => e.kind === "rise" && e.name === s.anchor);
  const samples = s.anchor
    ? (stats(s.readings, s.anchor, s.baselineFrom, s.baselineTo)?.points
        .length ?? 0)
    : 0;
  const sparse = !!s.anchor && samples < 2;
  const count = logs.filter((l) => l.at < (onset?.at ?? s.from)).length;
  function guidance() {
    if (!s.anchor && openingLog)
      return "Logged when the incident opened · " + openingLog.name;
    if (!s.anchor && s.ticket)
      return (
        s.ticket.description.split("\n")[0]?.slice(0, 160) ||
        "Start with the incident report."
      );
    if (s.baselineTo > s.from)
      return "Choose a baseline before focus to compare changes.";
    if (sparse)
      return (
        s.anchor +
        " has " +
        (samples ? "one baseline interval" : "no baseline readings") +
        ". Inspect individual observations before inferring a trend."
      );
    if (count)
      return (
        count +
        " log pattern" +
        (count === 1 ? " was" : "s were") +
        " absent from baseline and appeared before " +
        (onset
          ? "the rise in " + s.anchor + " at " + clock(onset.at) + " UTC"
          : "focus") +
        "."
      );
    if (onset)
      return (
        s.anchor +
        " rose at " +
        clock(onset.at) +
        " UTC. Compare the timing with other signals."
      );
    return "Review recorded events in time order.";
  }
  return {
    start,
    events,
    summary: guidance(),
    openingLog,
    omitted: Math.max(0, logs.length - 12),
    sparse,
  };
}

const title = (e: Event) =>
  e.kind === "rise" ? e.name + " rose above baseline" : e.name;
export function sequence(
  h: H<Msg>,
  s: Investigation,
  a: Actions,
  observations: string,
) {
  const { start, events, summary, openingLog, omitted, sparse } =
    eventSequence(s);
  const expanded = s.filters.sequence === "1";
  const extend = start < s.contextFrom;
  const range = stamp(start) + " – " + stamp(s.to) + " UTC";
  const method =
    "First matches for patterns missing from the filtered baseline logs. Missing samples can hide earlier activity. With at least two sampled baseline intervals, rises mark the first ten-second mean above both the baseline peak and 125% of its mean. Timing alone cannot establish cause.";
  const more = omitted
    ? omitted +
      " later log patterns omitted. Inspect Log changes for the full list."
    : "";
  const time =
    stamp(start).slice(0, 10) === stamp(s.to).slice(0, 10) ? clock : stamp;
  const inspect = (e: Event) =>
    e.kind === "log"
      ? a.set(
          {
            lens: "changes",
            pattern: e.name,
            detail: "first",
            samplePage: "",
            patternPage: "",
            ...(e.at < s.contextFrom ? { lookback: "2" } : {}),
          },
          "inspector",
        )
      : a.set(
          {
            lens: "timeline",
            sequence: "0",
            zoom: "0",
            cursor: String(e.at),
            ...(e.kind === "rise" && !s.tracks.includes(e.name)
              ? { tracks: [e.name, ...s.tracks].slice(0, 10).join(",") }
              : {}),
          },
          "panel",
        );
  const opening = s.opened;
  const highlights = new Set([
    events[0],
    events.find((e) => e.kind === "rise" && e.name === s.anchor),
    events.find((e) => e.kind === "incident"),
    events.find(
      (e) => e.kind === "log" && opening !== undefined && e.at > opening,
    ),
    events.at(-1),
  ]);
  const displayed = expanded ? events : events.filter((e) => highlights.has(e));
  const relative = (at: number) => {
    if (opening === undefined || expanded) return time(at);
    const seconds = Math.round(Math.abs(at - opening) / 1000);
    if (!seconds) return "0 s";
    return (
      (at < opening ? "−" : "+") +
      (seconds >= 60 ? Math.floor(seconds / 60) + "m " : "") +
      (seconds % 60) +
      "s"
    );
  };
  return h.section
    .class("ip-sequence", "wb-card")
    .attr("aria-label", "Event sequence")
    .children(
      h.h2.children("Event sequence"),
      h.p.class("ip-guidance").children(summary),
      !!displayed.length &&
        h.small.children(
          opening !== undefined && !expanded
            ? "Highlights relative to opening"
            : "Recorded times · UTC",
        ),
      !!displayed.length &&
        h.ol.children(
          displayed.map((e) =>
            h.li.children(
              h.button
                .class("ip-event", "ip-event-" + e.kind)
                .attr("title", stamp(e.at) + " UTC")
                .on("click", inspect(e))
                .children(
                  h.time.children(relative(e.at)),
                  h.span.children(
                    title(e),
                    expanded &&
                      e.at < s.from &&
                      h.small.children(" (before focus)"),
                  ),
                  icon(h, "chevron-right"),
                ),
            ),
          ),
        ),
      h.div.class("ip-row").children(
        !s.anchor &&
          openingLog &&
          button(h, {
            label: "Inspect opening log",
            onClick: inspect(openingLog),
          }),
        !s.anchor &&
          !openingLog &&
          s.ticket &&
          button(h, {
            label: "Read report",
            onClick: openTickets([s.ticket.id]),
          }),
        sparse &&
          h.a
            .class("wb-btn wb-btn-outline")
            .attr("href", observations)
            .children("Inspect submissions"),
        extend &&
          !expanded &&
          !sparse &&
          !!s.anchor &&
          events.some((e) => e.kind === "log" && e.at < s.from) &&
          button(h, {
            label: "Look 2 min earlier",
            onClick: a.set({ lens: "changes", lookback: "2" }, "panel"),
          }),
        button(h, {
          label: expanded ? "Show highlights" : "View sequence",
          onClick: a.set({ sequence: expanded ? "0" : "1" }),
        }).attr("aria-expanded", expanded ? "true" : "false"),
      ),
      expanded &&
        h.div.class("ip-stack").children(
          h.small.children(
            range,
            extend ? " · Includes up to two minutes before focus." : "",
          ),
          !events.length &&
            h.p.children(
              "No events meet these criteria. Inspect log changes or adjust the time window.",
            ),
          h.small.children(method, " ", more),
          h.div.class("ip-row").children(
            button(h, {
              label: "Inspect all log changes",
              onClick: a.set(
                { lens: "changes", ...(extend ? { lookback: "2" } : {}) },
                "panel",
              ),
            }),
            events.length > 0 &&
              button(h, {
                label: "Pin sequence",
                variant: "primary",
                onClick: a.pin(
                  "Event sequence",
                  [
                    "Sequence window · " + range,
                    ...events.map(
                      (e) =>
                        time(e.at) +
                        " · " +
                        title(e) +
                        (e.at < s.from ? " (before focus)" : ""),
                    ),
                    more,
                    method,
                  ]
                    .filter(Boolean)
                    .join("\n"),
                ),
              }),
          ),
        ),
    );
}
