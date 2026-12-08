import type { H } from "@dsiem/workbench-ui";
import { icon } from "@dsiem/ui-controls";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import type { Msg } from "./model";
import type { Study, Actions } from "./study";
import { logFilters } from "./log-filters";
import { facets, clearLogs } from "./facets";
import { select } from "./ui";

type Log = Study["logs"][number];
type Scope = Pick<
  Study,
  | "logs"
  | "from"
  | "to"
  | "contextFrom"
  | "baselineFrom"
  | "baselineTo"
  | "onset"
  | "opened"
  | "anchor"
  | "filters"
  | "synthetic"
>;
const number = new Intl.NumberFormat("en-US");
const decimal = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 4 });
const fmt = (n: number) => number.format(n);
const stamp = (at: number) =>
  new Date(at).toISOString().slice(0, 19).replace("T", " ");
const clock = (at: number) => stamp(at).slice(11);
const within = (l: Log, a: number, b: number) => l.at >= a && l.at < b;
const total = (rows: readonly Log[]) => rows.reduce((n, r) => n + r.count, 0);
const rate = (n: number, start: number, end: number) =>
  end > start ? (n * 60000) / (end - start) : undefined;
const perMinute = (n: number | undefined) =>
  n === undefined ? "No coverage" : decimal.format(n) + "/min";
const byTime = (a: Log, b: Log) => a.at - b.at;
const relative = (at: number, onset: number | undefined) => {
  if (onset === undefined) return "No onset";
  const delta = Math.round((at - onset) / 1000);
  return delta === 0
    ? "Same second"
    : fmt(Math.abs(delta)) + "s " + (delta < 0 ? "before" : "after");
};

const referenceTime = (s: Scope) => (s.anchor ? s.onset : s.opened);
export function rankPatterns(s: Scope) {
  const reference = referenceTime(s);
  const { order = "leads", background } = s.filters;
  const filters = logFilters(s.filters);
  const baselineCovered =
    s.synthetic || s.logs.some((l) => within(l, s.baselineFrom, s.baselineTo));
  const focusCovered =
    s.synthetic || s.logs.some((l) => within(l, s.from, s.to));
  const groups = Map.groupBy(
    s.logs.filter((l) => filters.matches(l)),
    (l) => l.pattern,
  );
  const leads = [];
  for (const [name, all] of groups) {
    const active = all
      .filter((l) => within(l, s.contextFrom, s.to))
      .sort(byTime);
    const baseline = all.filter((l) => within(l, s.baselineFrom, s.baselineTo));
    if (!active.length && !baseline.length) continue;
    const focus = active.filter((l) => l.at >= s.from);
    const count = total(focus),
      before = total(baseline),
      context = total(active) - count;
    const current = focusCovered ? rate(count, s.from, s.to) : undefined;
    const prior = baselineCovered
      ? rate(before, s.baselineFrom, s.baselineTo)
      : undefined;
    const delta =
      current !== undefined && prior !== undefined
        ? current - prior
        : undefined;
    const oldValues = new Set(baseline.flatMap(fields));
    const newValues = before
      ? [...new Set(focus.flatMap(fields).filter((v) => !oldValues.has(v)))]
      : [];
    const steady =
      !newValues.length &&
      !!prior &&
      delta !== undefined &&
      Math.abs(delta) <= prior * 0.1;
    const first = active[0] ?? baseline.toSorted(byTime)[0]!;
    const seen =
      active.length && !before
        ? Math.min(...all.map((l) => l.at))
        : active[0]?.at;
    const reason =
      !count && context
        ? "Preceding context only"
        : delta === undefined
          ? "Limited coverage"
          : !before
            ? "Absent in baseline"
            : !count
              ? "Absent in focus"
              : newValues.length
                ? "New field value · " + newValues[0]
                : steady
                  ? "Within 10% of baseline"
                  : delta > 0
                    ? "Rate increased"
                    : "Rate decreased";
    const priority = steady
      ? 4
      : !before && context && !count
        ? 0
        : !before &&
            seen !== undefined &&
            reference !== undefined &&
            seen < reference
          ? 1
          : !before && count
            ? 2
            : 3;
    leads.push({
      name,
      active,
      baseline,
      focus,
      count,
      before,
      context,
      current,
      prior,
      delta,
      steady,
      first,
      seen,
      reason,
      priority,
    });
  }
  const muted = leads.filter((p) => p.steady);
  const show =
    background === "show" ||
    (background !== "hide" && (order === "volume" || filters.active));
  const visible = leads.filter((p) => show || !p.steady);
  const earliest = (a: (typeof visible)[number], b: (typeof visible)[number]) =>
    (a.seen ?? Infinity) - (b.seen ?? Infinity);
  visible.sort((a, b) => {
    const rank =
      order === "volume"
        ? b.count - a.count
        : order === "earliest"
          ? earliest(a, b)
          : order === "change"
            ? (b.delta ?? -Infinity) - (a.delta ?? -Infinity)
            : a.priority - b.priority ||
              (a.priority <= 1 ? earliest(a, b) : 0) ||
              Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0);
    return rank || b.count - a.count || a.name.localeCompare(b.name);
  });
  return { visible, muted, show };
}
type Lead = ReturnType<typeof rankPatterns>["visible"][number];

function pageOf<T>(
  rows: readonly T[],
  value: string | undefined,
  size: number,
) {
  const start =
    Math.min(
      Math.max(0, Math.floor(Number(value) || 0)),
      Math.max(0, Math.ceil(rows.length / size) - 1),
    ) * size;
  return {
    start,
    items: rows.slice(start, start + size),
    size,
    total: rows.length,
  };
}
const fields = (l: Log) =>
  Object.entries(l.fields).map(([k, v]) => k + "=" + v);
function counts(rows: readonly Log[]) {
  const values = new Map<string, number>();
  for (const l of rows)
    for (const key of fields(l))
      values.set(key, (values.get(key) ?? 0) + l.count);
  return values;
}
export function examples(p: Lead, logs: readonly Log[], detail: string) {
  const rows = p.active.length ? p.active : p.baseline.toSorted(byTime);
  if (detail === "nearby")
    return logs
      .filter(
        (l) =>
          l.device === p.first.device && Math.abs(l.at - p.first.at) <= 45000,
      )
      .sort(byTime);
  if (detail === "first") return rows.filter((l) => l.at < p.first.at + 30000);
  if (detail === "rare") {
    const frequencies = counts(rows);
    const rarity = (l: Log) =>
      Math.min(...fields(l).map((k) => frequencies.get(k) ?? Infinity));
    return rows.toSorted(
      (a, b) => rarity(a) - rarity(b) || a.count - b.count || byTime(a, b),
    );
  }
  return rows.toSorted((a, b) => b.count - a.count || byTime(a, b));
}

const tabs = [
  ["examples", "Examples"],
  ["first", "First seen"],
  ["rare", "Rare"],
  ["nearby", "Surrounding"],
  ["fields", "Fields"],
  ["peers", "Cohorts"],
  ["query", "Query"],
] as const;
export function leadPreview(h: H<Msg>, s: Study, a: Actions) {
  const { visible } = rankPatterns(s);
  return h.section.class("wb-card", "ip-panel", "ip-stack").children(
    h.div.class("ip-row").children(
      h.h2.children("Log changes"),
      h.div.class("iw-spacer"),
      button(h, {
        label: "Browse patterns",
        onClick: a.set({ lens: "changes" }, "panel"),
      }),
    ),
    visible.length
      ? visible.slice(0, 3).map((p) =>
          h.button
            .class("ip-lead")
            .on(
              "click",
              a.set(
                {
                  lens: "changes",
                  pattern: p.name,
                  detail: "",
                  samplePage: "",
                  patternPage: "",
                },
                "inspector",
              ),
            )
            .children(
              h.strong.children(p.name),
              h.small.children(p.reason),
              h.span.children(fmt(p.count) + " in focus"),
              icon(h, "chevron-right"),
            ),
        )
      : h.p.children(
          "No matching changes. Browse patterns to adjust log filters or include steady activity.",
        ),
  );
}
export function changes(h: H<Msg>, s: Study, actions: Actions) {
  const f = s.filters;
  const filters = logFilters(f);
  const { visible, muted, show } = rankPatterns(s);
  const selected = visible.find((p) => p.name === s.pattern);
  const page = pageOf(
    visible,
    f.patternPage ||
      (selected
        ? String(Math.floor(visible.indexOf(selected) / 6))
        : undefined),
    6,
  );
  const detail = tabs.find(([id]) => id === f.detail)?.[0] ?? "examples";
  const small = (text: string) => h.span.class("pl-muted").children(text);
  const btn = (label: string, onClick: Msg, disabled = false) =>
    button(h, { label, onClick, disabled });
  const update = (patch: Record<string, string>) =>
    actions.set({ patternPage: "", samplePage: "", ...patch });
  const pager = (p: ReturnType<typeof pageOf>, key: string) =>
    p.total > p.size &&
    h.div
      .class("pl-row")
      .children(
        small(
          p.start +
            1 +
            "–" +
            (p.start + p.items.length) +
            " of " +
            fmt(p.total),
        ),
        btn(
          "Previous",
          actions.set({ [key]: String(p.start / p.size - 1) }),
          p.start === 0,
        ),
        btn(
          "Next",
          actions.set({ [key]: String(p.start / p.size + 1) }),
          p.start + p.size >= p.total,
        ),
      );
  const earlier =
    s.contextFrom > s.start &&
    s.filters.lookback !== "5" &&
    s.filters.lookback !== "10" &&
    btn(
      s.contextFrom === s.from
        ? "Look 2 min earlier"
        : "Include 5 min before focus",
      update({ lookback: s.contextFrom === s.from ? "2" : "5" }),
    );
  const level = (label: string) =>
    h.span.class("pl-level").attr("data-level", label).children(label);
  const showFields = (p: Lead) => {
    const a = counts(p.focus),
      b = counts(p.baseline),
      c = counts(p.active.filter((l) => l.at < s.from));
    const keys = [...new Set([...a.keys(), ...b.keys(), ...c.keys()])];
    const change = (k: string) =>
      Math.abs(
        (a.get(k) ?? 0) / (p.count || 1) - (b.get(k) ?? 0) / (p.before || 1),
      );
    const values = pageOf(
      keys.sort((x, y) => change(y) - change(x)),
      f.samplePage,
      10,
    );
    return h.div.class("pl-stack").children(
      small(
        "Event counts by field value, ordered by change in share. Aggregates use representative fields.",
      ),
      !keys.length && "No structured fields recorded.",
      keys.length > 0 &&
        h.table.children(
          h.thead.children(
            h.tr.children(
              ["Value", "Focus", "Baseline", "Earlier"].map((v) =>
                h.th.children(v),
              ),
            ),
          ),
          h.tbody.children(
            values.items.map((k) =>
              h.tr.children(
                h.td.children(k),
                [a, b, c].map((m) => h.td.children(fmt(m.get(k) ?? 0))),
              ),
            ),
          ),
        ),
      pager(values, "samplePage"),
    );
  };
  const showPeers = (p: Lead) => {
    const from = p.context && !p.count ? s.contextFrom : s.from;
    const to = from === s.from ? s.to : s.from;
    const peerRows = s.peerLogs.filter((l) => within(l, from, to));
    const peerCount = total(
      peerRows.filter((l) => l.pattern === p.name && filters.matches(l)),
    );
    const block = (
      label: string,
      n: number,
      devices: number,
      covered: boolean,
    ) =>
      h.div
        .class("pl-note")
        .children(
          h.strong.children(label + " · " + fmt(devices) + " devices"),
          h.div.children(
            devices && covered
              ? perMinute(rate(n / devices, from, to)) + " per device"
              : "No coverage",
          ),
          small(fmt(n) + " recorded events"),
        );
    return h.div
      .class("pl-stack")
      .children(
        small(
          (from === s.from ? "Focus" : "Preceding context") +
            " · " +
            clock(from) +
            "–" +
            clock(to) +
            " UTC",
        ),
        block(
          "Selected",
          from === s.from ? p.count : p.context,
          s.deviceCount,
          from !== s.from || p.current !== undefined,
        ),
        block(
          "Peers",
          peerCount,
          s.peerCount,
          s.synthetic || peerRows.length > 0,
        ),
      );
  };
  const inspect = (p: Lead) => {
    const summary =
      fmt(p.count) +
      " in focus (" +
      perMinute(p.current) +
      "), " +
      fmt(p.before) +
      " in baseline (" +
      perMinute(p.prior) +
      "), " +
      fmt(p.context) +
      " in preceding context.";
    const samples = pageOf(examples(p, s.logs, detail), f.samplePage, 5);
    const region = (l: Log) =>
      within(l, s.from, s.to)
        ? "Focus"
        : within(l, s.contextFrom, s.from)
          ? "Preceding context"
          : within(l, s.baselineFrom, s.baselineTo)
            ? "Baseline"
            : "Outside focus";
    const representative =
      p.first.synthetic ||
      p.active.some((l) => l.count > 1) ||
      p.baseline.some((l) => l.count > 1);
    const source = representative
      ? "Representative messages. Counts include the events each row represents."
      : "Recorded messages. Gaps may reflect missing telemetry.";
    const first =
      stamp(p.first.at) + " UTC · " + p.first.device + " · " + p.first.line;
    const messageList = h.div.class("pl-stack").children(
      small(
        detail === "nearby"
          ? "Ignoring log filters. All patterns on " +
              p.first.device +
              " within 45 seconds of the first example."
          : detail === "first"
            ? "First 30 seconds in the selected interval."
            : detail === "rare"
              ? "Least frequent field values first, then smallest event counts."
              : "Largest event counts first.",
      ),
      small(source),
      samples.items.map((l) =>
        h.article.class("pl-message").children(
          h.div
            .class("pl-row")
            .children(
              level(l.level),
              small(stamp(l.at) + " UTC · " + region(l)),
            ),
          h.strong.children(l.device),
          l.version && " · " + l.version,
          h.pre.children(l.line),
          small(l.synthetic ? "Generated example" : "Retained submission"),
          h.div.class("pl-levels").children(
            Object.entries(l.fields).map(([key, value]) =>
              h.button
                .class("wb-btn", "pl-field")
                .attrs({
                  "aria-label": "Filter by " + key + "=" + value,
                  "aria-pressed": filters.include.has(key, value)
                    ? "true"
                    : "false",
                  title: "Toggle this field filter",
                })
                .on("click", update(filters.toggle(key, value)))
                .children(key + "=" + value),
            ),
          ),
          l.count > 1 && small("Represents " + fmt(l.count) + " events"),
          h.div.children(
            btn(
              "Pin message",
              actions.pin(
                l.pattern,
                stamp(l.at) +
                  " UTC · " +
                  l.device +
                  " · " +
                  l.version +
                  " · " +
                  region(l) +
                  "\n" +
                  l.line +
                  "\n" +
                  (l.synthetic
                    ? "Generated example · " +
                      fmt(l.count) +
                      " represented events"
                    : "Retained submission"),
              ),
            ),
          ),
        ),
      ),
      pager(samples, "samplePage"),
    );
    const interval = (a: number, b: number) =>
      stamp(a) + " – " + stamp(b) + " UTC";
    const query = h.div
      .class("pl-stack")
      .children(
        h.strong.children("Log selection · " + fmt(s.deviceCount) + " devices"),
        "Pattern equals “" + p.name + "” · " + (filters.labels || "all logs"),
        h.div.children("Focus · " + interval(s.from, s.to)),
        h.div.children("Baseline · " + interval(s.baselineFrom, s.baselineTo)),
        s.contextFrom < s.from &&
          h.div.children("Context · " + interval(s.contextFrom, s.from)),
        small(
          "Intervals include their start and exclude their end. Generated counts use the start of each ten-second bucket. Rates divide event counts by elapsed minutes. Search and field filters apply before counts and rates are calculated. " +
            source,
        ),
      );
    const related = relatedSignal(p.name, s);
    return h.aside
      .class("pl-inspector pl-stack")
      .attrs({
        "aria-label": "Evidence inspector",
        id: "study-inspector",
        tabindex: "-1",
      })
      .children(
        h.div.class("pl-row").children(
          level(p.first.level),
          h.button
            .class("wb-btn", "wb-btn-ghost", "pl-return")
            .on("click", actions.set({}, "leads"))
            .children("← Back to patterns"),

          btn(
            "Pin evidence",
            actions.pin(
              p.name,
              [
                summary,
                detail === "fields"
                  ? Array.from(counts(p.focus))
                      .slice(0, 10)
                      .map(([v, n]) => v + " · " + fmt(n) + " in focus")
                      .join("\n")
                  : "",
                detail === "peers" ? peerSummary(s, p) : "",

                (p.first.synthetic
                  ? "Generated example · "
                  : "Retained submission · ") + first,
              ].join("\n"),
            ),
          ),
        ),
        h.h3.children(p.name),
        h.div.class("pl-row").children(
          btn(
            "Locate on timeline",
            actions.set(
              {
                lens: "timeline",
                sequence: "0",
                zoom: "0",
                cursor: String(p.first.at),
              },
              "panel",
            ),
          ),
          related &&
            btn(
              "Add " + related,
              actions.set(
                {
                  tracks: [...s.tracks, related].join(","),
                  lens: "timeline",
                  sequence: "0",
                  zoom: "0",
                  cursor: String(p.first.at),
                },
                "panel",
              ),
              s.tracks.length >= 10,
            ),
          earlier,
        ),

        h.div.children(summary),
        h.div.class("wb-segments", "pl-tabs").children(
          tabs.map(([id, label]) =>
            h.button
              .class("wb-segment")
              .attr("aria-pressed", id === detail ? "true" : "false")
              .on("click", actions.set({ detail: id, samplePage: "" }))
              .children(label),
          ),
        ),
        detail === "fields"
          ? showFields(p)
          : detail === "peers"
            ? showPeers(p)
            : detail === "query"
              ? query
              : messageList,
      );
  };
  return h.section.class("pl").children(
    h.h2.children("What changed around this symptom?"),
    small(
      "Rates compare focus with " +
        clock(s.baselineFrom) +
        "–" +
        clock(s.baselineTo) +
        " UTC. Filter counts include focus, baseline and preceding context.",
    ),
    h.div.class("pl-grid").children(
      h.div.class("pl-stack").children(
        h.div.class("iw-tools").children(
          h.label.class("iw-search").children(
            h.input
              .class("wb-input")
              .attr("type", "search")
              .attr("aria-label", "Filter log patterns")
              .attr("placeholder", "Search logs, “exact phrases” or -exclude…")
              .value(f.logSearch ?? "")
              .on("input", (e) => update({ logSearch: e.value })),
          ),
          select(
            h,
            "Order patterns",
            f.order || "leads",
            [
              ["leads", "Investigative leads"],
              ["earliest", "Earliest seen"],
              ["change", "Largest rate increase"],
              ["volume", "Most events"],
            ],
            (order) => update({ order, background: "" }),
          ),
        ),
        facets(h, s, update),
        h.div
          .class("pl-head pl-columns")
          .children(
            "Pattern · " + fmt(visible.length),
            h.span.children(
              s.anchor
                ? "First seen vs " + s.anchor
                : s.opened !== undefined
                  ? "First seen vs opening"
                  : "First seen",
            ),
            h.span.children("Focus / baseline"),
          ),
        !visible.length &&
          h.div
            .class("pl-note")
            .children(
              "No patterns match. Try a wider interval or clear the local filters. ",
              btn(
                "Clear filters",
                update({ ...clearLogs, background: "show" }),
              ),
            ),
        h.div.attrs({ id: "study-leads", tabindex: "-1" }).children(
          page.items.map((p) =>
            h.button
              .class("pl-lead", "pl-columns")
              .attr("aria-pressed", p === selected ? "true" : "false")
              .on(
                "click",
                actions.set(
                  {
                    pattern: p === selected ? "" : p.name,
                    detail: "",
                    samplePage: "",
                  },
                  p === selected ? undefined : "inspector",
                ),
              )
              .children(
                h.span.children(
                  h.strong.children(p.name),
                  h.span
                    .class("pl-row")
                    .children(level(p.first.level), small(p.reason)),
                  p.context > 0 &&
                    small(fmt(p.context) + " in preceding context"),
                ),
                h.span.children(
                  p.seen === undefined
                    ? "Baseline only"
                    : relative(p.seen, referenceTime(s)),
                  p.seen !== undefined && small(clock(p.seen) + " UTC"),
                ),
                h.span.children(
                  perMinute(p.current),
                  small(perMinute(p.prior) + " baseline"),
                  small(fmt(p.count) + " in focus"),
                ),
              ),
          ),
        ),
        pager(page, "patternPage"),
        muted.length > 0 &&
          h.label.class("pl-row").children(
            h.input
              .attr("type", "checkbox")
              .checked(show)
              .on("change", update({ background: show ? "hide" : "show" })),
            "Show " +
              fmt(muted.length) +
              " steady patterns · " +
              fmt(muted.reduce((n, p) => n + p.count, 0)) +
              " focus events remain in the timeline",
          ),
        h.details.children(
          h.summary.children("How these leads are ordered"),
          h.p.children(
            "Context-only appearances come first, followed by new patterns seen before the symptom, other new patterns, then absolute rate changes. Steady rates are within 10% of baseline and have no new field values. Most events includes steady patterns by default. Level never raises the rank. Times show the earliest recorded match for new patterns and the first match in focus or context for recurring patterns. Timing alone cannot establish cause.",
          ),
        ),
      ),
      selected
        ? inspect(selected)
        : h.aside
            .class("pl-inspector pl-stack")
            .children(
              small("Evidence inspector"),
              h.h3.children("Start with a change, then read the logs."),
              h.div.children(
                "Choose a pattern to inspect messages, compare peers and pin evidence.",
              ),
              earlier &&
                h.div
                  .class("pl-note pl-stack")
                  .children(
                    h.strong.children("Could the trigger be earlier?"),
                    "Expand the preceding context while keeping the same focus and baseline.",
                    h.div.children(earlier),
                  ),
              small(
                "INFO and DEBUG can be useful leads. Log level does not affect ranking.",
              ),
            ),
    ),
  );
}

function peerSummary(s: Study, p: Lead) {
  const from = p.context && !p.count ? s.contextFrom : s.from;
  const to = from === s.from ? s.to : s.from;
  const filters = logFilters(s.filters);
  const n = total(
    s.peerLogs.filter(
      (l) => within(l, from, to) && l.pattern === p.name && filters.matches(l),
    ),
  );
  return (
    "Peers · " +
    fmt(n) +
    " events on a comparison population of " +
    s.peerCount +
    " devices · " +
    clock(from) +
    "–" +
    clock(to) +
    " UTC"
  );
}
function relatedSignal(pattern: string, s: Study) {
  const candidates = /pool configuration|pool restored|pool settings/i.test(
    pattern,
  )
    ? ["Pool limit", "Busy connections"]
    : /acquisition|pool wait/i.test(pattern)
      ? ["Pool waiters", "Pool wait", "Pool limit"]
      : /retried|retry/i.test(pattern)
        ? ["Retries", "Upload backlog"]
        : /queued|replay/i.test(pattern)
          ? ["Upload backlog", "Retries"]
          : /timeout/i.test(pattern)
            ? ["Timeouts", "Upstream latency"]
            : /lookup/i.test(pattern)
              ? ["DNS lookup"]
              : /acknowledged/i.test(pattern)
                ? ["Upload rate"]
                : [];
  return candidates.find(
    (name) =>
      !s.tracks.includes(name) &&
      s.signals.some((signal) => signal.name === name),
  );
}
