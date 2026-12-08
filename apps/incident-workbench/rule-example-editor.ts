import type { H } from "@dsiem/workbench-ui";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import { incidentQuotes } from "./discussion-navigation";
import { conclusionText } from "./conclusion";
import { telemetry, units, type RuleExampleInput } from "./domain";
import type { Model } from "./model";
import { scopeText, studyFilters, within, type Investigation } from "./study";
import { field, select } from "./ui";

export function prepareExample(m: Model, s: Investigation): RuleExampleInput {
  const incident = s.ticket?.id ?? "";
  const title = s.ticket
    ? incident + " · " + s.ticket.title
    : "Fleet investigation";
  const conclusion = s.ticket?.conclusion?.value;
  return {
    name: title,
    incident,
    revision: m.snapshot.revision,
    filters: {
      ...studyFilters(s),
      lens: "evidence",
      windowStart: String(s.start),
      windowEnd: String(s.end),
    },
    notes: [
      title,
      scopeText(s),
      conclusion && conclusionText(conclusion),
      ...incidentQuotes(m.snapshot.workspace, incident)
        .filter((q) => m.commentDrafts["example:" + q.id] === "yes")
        .map((q) => q.quote),
    ]
      .filter(Boolean)
      .join("\n\n"),
    pins: (m.snapshot.workspace.pins ?? []).filter(
      (p) => p.incident === incident && !m.omittedPins.includes(p.id),
    ),
    samples: telemetry(m.snapshot.workspace).filter(
      ({ at, observation }) =>
        within(at, s.start, s.end) &&
        s.cohort(observation.device) &&
        (!s.version || s.version === observation.version),
    ),
    expected: [],
  };
}

const pageSize = 12;
export function exampleEditor<M>(
  h: H<M>,
  example: RuleExampleInput,
  offset: number,
  change: (example: RuleExampleInput, offset: number) => M,
  remove: M,
) {
  const { samples, expected, pins } = example;
  const positives = expected.filter((e) => e.match).length;
  return [
    field(
      h,
      "Example name",
      h.input
        .class("wb-input")
        .value(example.name)
        .on("input", (e) => change({ ...example, name: e.value }, offset)),
    ),
    h.a
      .attr("href", "#telemetry?" + new URLSearchParams(example.filters))
      .children("Reopen investigation with current data"),
    h.p.class("ip-text").children(example.notes),
    ...pins.map((pin) =>
      h.details.children(
        h.summary.children(pin.title),
        h.p.class("ip-text").children(pin.note),
        h.p.class("ip-text").children(pin.body),
        h.p.class("wb-caption").children(pin.scope),
      ),
    ),
    h.p
      .class("wb-caption")
      .children(
        "Captured at workspace revision " +
          example.revision +
          ". Pins and generated aggregates provide context only.",
      ),
    ...(samples.length
      ? [
          h.strong.children("Expected openings"),
          h.p.children(
            "Label at least one opening to save all " +
              samples.length +
              " submitted rows for the selected devices and versions across the full window. Unmarked rows provide sequence context. Log filters do not apply.",
          ),
          h.p
            .attr("role", "status")
            .children(
              expected.length
                ? positives +
                    " should match · " +
                    (expected.length - positives) +
                    " should not match. Test draft uses current submissions. Replay these rows in Review after saving."
                : "No labels yet. Saving now keeps only the investigation context.",
            ),
          samples.length > pageSize &&
            h.div.class("ip-row").children(
              button(h, {
                label: "Previous rows",
                disabled: offset === 0,
                onClick: change(example, offset - pageSize),
              }),
              h.span.children(
                offset +
                  1 +
                  "–" +
                  Math.min(offset + pageSize, samples.length) +
                  " of " +
                  samples.length,
              ),
              button(h, {
                label: "Next rows",
                disabled: offset + pageSize >= samples.length,
                onClick: change(example, offset + pageSize),
              }),
            ),
          ...samples
            .slice(offset, offset + pageSize)
            .map(({ at, observation }, row) => {
              const index = offset + row;
              const { signal, device, version } = observation;
              const label =
                signal.kind === "log"
                  ? signal.line
                  : signal.metric +
                    " " +
                    signal.previous +
                    " → " +
                    signal.value +
                    units[signal.metric];
              const selected = expected.find((e) => e.index === index);
              return h.div
                .class("iw-example-row")
                .key(String(index))
                .children(
                  h.div.children(
                    h.small.children(
                      "#" +
                        index +
                        " · " +
                        new Date(at).toISOString() +
                        " · " +
                        device +
                        (version ? " · " + version : ""),
                    ),
                    h.p.children(label),
                  ),
                  select(
                    h,
                    "Expected opening for row " + index,
                    selected ? String(selected.match) : "",
                    [
                      ["", "Context only"],
                      ["true", "Should match"],
                      ["false", "Should not match"],
                    ],
                    (value) => {
                      const next = expected.filter((e) => e.index !== index);
                      if (value) next.push({ index, match: value === "true" });
                      return change({ ...example, expected: next }, offset);
                    },
                  ),
                );
            }),
        ]
      : [
          h.p.children(
            "No submitted observations in this selection. Saving keeps the investigation context without a replay.",
          ),
        ]),
    h.div.children(button(h, { label: "Detach example", onClick: remove })),
  ];
}
