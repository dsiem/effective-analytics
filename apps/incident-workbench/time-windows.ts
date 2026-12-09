import type { H } from "@dsiem/workbench-ui";
import { filterPopover } from "./filter-popover";
import { M, type Msg } from "./model";
import {
  clock,
  minute,
  stamp,
  type Actions,
  type Investigation,
} from "./study";
import { field, menuField, select } from "./ui";

function intervals(h: H<Msg>, s: Investigation, a: Actions) {
  const iso = (at: number) => new Date(at).toISOString().slice(0, -1);
  const edit = (
    label: string,
    key: string,
    value: number,
    min: number,
    max: number,
  ) =>
    field(
      h,
      label,
      h.input
        .class("wb-input")
        .attrs({
          type: "datetime-local",
          step: "0.001",
          min: iso(min),
          max: iso(max),
        })
        .value(iso(value))
        .on("change", (e) => {
          const time = Date.parse(e.value + "Z");
          if (time >= min && time <= max) return a.set({ [key]: String(time) });
        }),
    );
  return h.div
    .class("ip-precise")
    .children(
      h.div
        .class("ip-interval-fields")
        .children(
          edit("Focus start", "from", s.from, s.start, s.to - 1),
          edit("Focus end", "to", s.to, s.from + 1, s.end),
          edit(
            "Baseline start",
            "baselineFrom",
            s.baselineFrom,
            s.start,
            s.baselineTo - 1,
          ),
          edit(
            "Baseline end",
            "baselineTo",
            s.baselineTo,
            s.baselineFrom + 1,
            s.end,
          ),
        ),
      h.small.children(
        "End times are exclusive. Choose a baseline before focus for hypothesis checks.",
      ),
    );
}
export function timeWindows(
  h: H<Msg>,
  {
    s,
    actions,
    open,
    reset,
    canReset,
  }: {
    s: Investigation;
    actions: Actions;
    open: boolean;
    reset: Msg;
    canReset: boolean;
  },
) {
  const presets = [
    {
      id: "spike",
      label: "Spike",
      from: s.pivot - (s.synthetic ? 20000 : 2 * minute),
      to: s.pivot + (s.synthetic ? 220_000 : 3 * minute),
    },
    {
      id: "onset",
      label: "Onset",
      from: s.pivot - 2 * minute,
      to: s.pivot + minute,
    },
    {
      id: "recovery",
      label: "Recovery",
      from: s.pivot + minute,
      to: s.end,
    },
    { id: "full", label: "Full window", from: s.start, to: s.end },
  ];
  const preset = presets.find((p) => p.from === s.from && p.to === s.to);
  return filterPopover(h, {
    id: "investigation-time-windows",
    title: "Time windows",
    kind: "time",
    count: 0,
    open,
    onOpenChange: (open) => M.ShowScope({ menu: "time", open }),
    fields: () => [
      menuField(
        h,
        "Focus interval",
        select(
          h,
          "Focus interval",
          preset?.id ?? "custom",
          [
            ...(!preset ? [["custom", "Custom interval"] as const] : []),
            ...presets.map((p) => [p.id, p.label] as const),
          ],
          (id) => {
            const p = presets.find((x) => x.id === id) ?? presets[0]!;
            return actions.set({
              from: String(p.from),
              to: String(p.to),
              zoom: "0",
              cursor: String(p.from),
            });
          },
        ),
      ),
      intervals(h, s, actions),
    ],
    summary: "All times in UTC",
    reset: {
      message: reset,
      disabled: !canReset,
      title: "Reset time windows",
    },
  });
}

export function timeReadout(h: H<Msg>, s: Investigation) {
  const openingDate = stamp(s.from).slice(0, 10);
  const dates = [s.to, s.baselineFrom, s.baselineTo].map((at) =>
    stamp(at).slice(0, 10),
  );
  const edgesShareDate = dates.every((day) => day === openingDate);
  const edgesShareYear = dates.every(
    (day) => day.slice(0, 4) === openingDate.slice(0, 4),
  );
  const date = edgesShareDate
    ? undefined
    : new Intl.DateTimeFormat("en", {
        timeZone: "UTC",
        month: "short",
        day: "numeric",
        ...(!edgesShareYear && { year: "numeric" }),
      });
  const range = (start: number, end: number) => {
    if (!date) return clock(start) + "–" + clock(end);
    const first = date.format(start);
    const last = date.format(end);
    return (
      first +
      " " +
      clock(start) +
      "–" +
      (first === last ? "" : last + " ") +
      clock(end)
    );
  };
  const focus = range(s.from, s.to);
  const baseline = range(s.baselineFrom, s.baselineTo);
  return h.small
    .class("ip-window-readout")
    .attr("title", "Focus " + focus + " · Baseline " + baseline + " UTC")
    .children(
      h.span.children(h.strong.children("Focus"), " ", focus),
      h.span
        .class("ip-window-period")
        .children(
          h.span.attr("aria-hidden", "true").children(" · "),
          h.strong.children("Baseline"),
          " ",
          baseline,
        ),
      " UTC",
    );
}
