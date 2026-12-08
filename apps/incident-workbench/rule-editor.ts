import {
  button,
  dialog,
  dialogHeader,
} from "@dsiem/workbench-ui/workspace-frame";
import { Schema } from "effect";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { affected } from "./changes";
import {
  contextMinutes,
  describe,
  ingest,
  lineage,
  metrics,
  Resolution,
  resolutions,
  severities,
  Severity,
  units,
  versions,
  type Condition,
  type Observation,
  type Rule,
  type Workspace,
} from "./domain";
import { field, select as dropdown } from "./ui";

const signals = [...metrics, "Log"] as const;
const comparisons = ["above", "below", "increase", "decrease"] as const;
const labels = {
  above: "Is above",
  below: "Is below",
  increase: "Increases by at least",
  decrease: "Decreases by at least",
};

const fields = {
  signal: Schema.Literals(signals),
  value: Schema.String,
  log: Schema.String,
};

export const Draft = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("rule"),
    ...fields,
    id: Schema.String,
    name: Schema.String,
    description: Schema.String,
    referenceSql: Schema.String,
    pipeline: Schema.Boolean,
    parentId: Schema.NullOr(Schema.String),
    autoResolve: Schema.NullOr(Resolution),
    severity: Severity,
    comparison: Schema.Literals(comparisons),
  }),
  Schema.Struct({
    kind: Schema.Literal("observation"),
    ...fields,
    device: Schema.String,
    version: Schema.String,
    previous: Schema.String,
  }),
]);
export type Draft = typeof Draft.Type;

export function newRule(rule?: Rule, parentId?: string): Draft {
  const condition = rule?.condition ?? {
    kind: "above",
    metric: "CPU",
    value: 90,
  };
  return {
    kind: "rule",
    id: rule?.id ?? "",
    name: rule?.name ?? "",
    description: rule?.description ?? "",
    referenceSql: rule?.referenceSql ?? "",
    pipeline: !!rule?.condition,
    parentId: rule ? rule.parentId : parentId || null,
    autoResolve: rule?.autoResolve ?? null,
    severity: rule?.severity ?? "Medium",
    signal: condition.kind === "log" ? "Log" : condition.metric,
    log: condition.kind === "log" ? condition.pattern : "",
    comparison: condition.kind === "log" ? "above" : condition.kind,
    value: condition.kind === "log" ? "" : String(condition.value),
  };
}

export function newObservation(): Draft {
  return {
    kind: "observation",
    device: "edge-17",
    version: "4.8.2",
    signal: "CPU",
    previous: "62",
    value: "96",
    log: "",
  };
}

function ruleId(name: string, rules: readonly Rule[]) {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 64)
      .replace(/^-|-$/g, "") || "rule";
  let id = base;
  for (let i = 2; id === "manual" || rules.some((rule) => rule.id === id); i++)
    id = base + "-" + i;
  return id;
}

function reading(text: string, max: number) {
  const n = Number(text);
  return text.trim() && Number.isFinite(n) && n >= 0 && n <= max ? n : null;
}

function ruleCondition(
  draft: Extract<Draft, { kind: "rule" }>,
): Condition | string {
  const { signal, comparison } = draft;
  if (signal === "Log") {
    return draft.log.trim()
      ? { kind: "log", pattern: draft.log }
      : "Enter text to match in a log line.";
  }
  const relative = comparison === "increase" || comparison === "decrease";
  const bounded = relative ? comparison === "decrease" : signal !== "Latency";
  const value = reading(draft.value, bounded ? 100 : Infinity);
  if (value === null)
    return bounded
      ? "Enter a percentage from 0 to 100."
      : "Enter a nonnegative number.";
  if (relative && value === 0) return "Enter a change greater than zero.";
  if (comparison === "below" && value === 0)
    return "Readings cannot fall below zero.";
  if (comparison === "above" && bounded && value === 100)
    return "Choose a threshold below 100%.";
  return { kind: comparison, metric: signal, value };
}

function observation(
  draft: Extract<Draft, { kind: "observation" }>,
): Observation | string {
  const source = { device: draft.device.trim(), version: draft.version.trim() };
  if (!source.device) return "Enter a device name.";
  if (draft.signal === "Log") {
    return draft.log.trim()
      ? { ...source, signal: { kind: "log", line: draft.log } }
      : "Enter a log line.";
  }
  const max = draft.signal === "Latency" ? Infinity : 100;
  const previous = reading(draft.previous, max);
  const value = reading(draft.value, max);
  if (previous === null || value === null)
    return max === 100
      ? "Enter both readings as percentages from 0 to 100."
      : "Enter two nonnegative readings in milliseconds.";
  return {
    ...source,
    signal: { kind: "metric", metric: draft.signal, previous, value },
  };
}

export function editor<M>(
  h: Html.H<M>,
  draft: Draft,
  workspace: Workspace,
  actions: {
    now: number;
    saving?: boolean;
    checking?: boolean;
    stale?: boolean;
    results?: View.Content<M> | null;
    preview?: (rule: Rule) => M;
    error?: string;
    change: (draft: Draft) => M;
    close: M;
    save: (rule: Rule) => M;
    submit: (observation: Observation) => M;
  },
): View.Content<M> {
  const input = (
    label: string,
    value: string,
    change: (value: string) => M,
    numeric = false,
  ) =>
    field(
      h,
      label,
      h.input
        .class("wb-input")
        .attr("type", numeric ? "number" : "text")
        .attr("step", numeric ? "any" : undefined)
        .attr("min", numeric ? "0" : undefined)
        .value(value)
        .on("input", (e) => change(e.value)),
    );
  function select<T extends string>(
    label: string,
    choices: readonly T[],
    selected: T,
    change: (value: T) => M,
    display: (value: T) => string = (value) => value,
  ) {
    return field(
      h,
      label,
      dropdown(
        h,
        label,
        selected,
        choices.map((value) => [value, display(value)] as const),
        (value) => change(choices.find((item) => item === value) ?? selected),
      ),
    );
  }
  const signal = select("Signal", signals, draft.signal, (value) =>
    actions.change({ ...draft, signal: value }),
  );

  const frame = (
    title: string,
    description: string,
    submitLabel: string,
    send: M | undefined,
    controls: View.Children<M, never>,
  ) =>
    dialog(h, {
      id: "telemetry-editor",
      className: "wb-dialog-panel iw-dialog",
      onClose: actions.close,
      children: (heading) => [
        dialogHeader(h, {
          title: heading.children(title),
          description,
          disabled: !!actions.saving,
          onClose: actions.close,
        }),
        h.form
          .class("iw-form")
          .on("submit", () => (actions.saving ? undefined : send), {
            preventDefault: true,
          })
          .children(
            controls,
            actions.error &&
              h.p
                .class("iw-error")
                .attr("role", "alert")
                .children(actions.error),
            h.div.class("iw-actions").children(
              button(h, {
                label: "Cancel",
                onClick: actions.close,
                disabled: !!actions.saving,
              }),
              button(h, {
                label: submitLabel,
                variant: "primary",
                type: "submit",
                busy: !!actions.saving,
                disabled: send === undefined,
              }),
            ),
          ),
      ],
    });

  if (draft.kind === "rule") {
    const description = draft.description.trim();
    const name =
      draft.name.trim() ||
      description.split(/\r?\n/, 1)[0]!.slice(0, 100).trim();
    const duplicate = workspace.rules.some(
      (rule) =>
        rule.id !== draft.id && rule.name.toLowerCase() === name.toLowerCase(),
    );
    const referenceSql = draft.referenceSql.trim() || null;
    const condition = draft.pipeline ? ruleCondition(draft) : null;
    const parents = draft.parentId
      ? lineage(workspace.rules, draft.parentId)
      : [];
    const parentMissing = draft.parentId !== null && parents.length === 0;
    const parentLabel = "Parent rule";
    const parent = dropdown(
      h,
      parentLabel,
      draft.parentId ?? "",
      [
        ["", "None (root rule)"],
        ...workspace.rules.map((rule) => [rule.id, rule.name] as const),
      ],
      (id) => actions.change({ ...draft, parentId: id || null }),
    ).disabled(!!draft.id);
    const relative =
      draft.comparison === "increase" || draft.comparison === "decrease";
    const problem = duplicate
      ? "Another rule already uses this name."
      : !description
        ? "Describe the event or sequence of events."
        : parentMissing
          ? "Choose an existing parent rule."
          : draft.pipeline && !referenceSql
            ? "Add reference SQL or uncheck Configure pipeline."
            : undefined;
    const stored = workspace.rules.find((rule) => rule.id === draft.id);
    const history = versions(workspace, draft.id || draft.parentId || "");
    const published = history.findLast((version) => version.published);
    const deployed = published?.rules.find((rule) => rule.id === draft.id);
    const draftVersion = (history.at(-1)?.number ?? 0) + 1;
    const validRule: Rule | undefined =
      !problem && typeof condition !== "string"
        ? {
            id: draft.id || ruleId(name, workspace.rules),
            name,
            description,
            referenceSql,
            parentId: draft.parentId,
            autoResolve: draft.autoResolve,
            severity: draft.severity,
            enabled: stored?.enabled ?? true,
            condition,
          }
        : undefined;
    const locked = actions.saving || actions.stale;
    const save = validRule && !locked ? actions.save(validRule) : undefined;
    const test =
      validRule?.referenceSql && !locked
        ? actions.preview?.(validRule)
        : undefined;
    const section = (
      number: number,
      title: string,
      explanation: string | null,
      controls: View.Children<M, never>,
    ) =>
      h.section
        .class("iw-rule-editor-card")
        .children(
          h.header
            .class("iw-rule-editor-card-heading")
            .children(
              h.span
                .class("iw-rule-editor-step")
                .attr("aria-hidden", "true")
                .children(String(number)),
              h.div.children(
                h.h2.children(title),
                explanation && h.p.class("wb-caption").children(explanation),
              ),
            ),
          h.div.class("iw-rule-editor-fields").children(controls),
        );
    const definition = section(1, "Describe the event", null, [
      field(
        h,
        "Description",
        h.textarea
          .class("wb-input")
          .attr("rows", "3")
          .attr(
            "placeholder",
            "What happens, on which device, and in what order or time window?",
          )
          .value(draft.description)
          .on("input", (e) =>
            actions.change({ ...draft, description: e.value }),
          ),
      ),
      input("Rule name (defaults to the first line)", draft.name, (name) =>
        actions.change({ ...draft, name }),
      ),
      draft.id
        ? h.p
            .class("wb-caption")
            .children(
              draft.parentId
                ? "Parent rule · " + parents.at(-1)?.name
                : "Root rule",
            )
        : field(h, parentLabel, parent),
    ]);
    const reference = section(
      2,
      "Find instances",
      "Optional. Return one id per matching opening observation. Include any inherited conditions.",
      [
        field(
          h,
          "Reference SQL",
          h.textarea
            .class("wb-input")
            .attr("rows", "5")
            .attr("spellcheck", "false")
            .attr(
              "placeholder",
              "SELECT id FROM observations\nWHERE metric = 'CPU' AND value > 90",
            )
            .class("iw-rule-editor-sql")
            .value(draft.referenceSql)
            .on("input", (e) =>
              actions.change({ ...draft, referenceSql: e.value }),
            ),
        ),
        h.p
          .class("wb-caption")
          .children(
            h.code.children(
              "observations(id, at_ms, device, version, metric, value, previous, line)",
            ),
            " contains retained submissions. Times are Unix milliseconds. IDs start at zero within each snapshot.",
          ),
        actions.results &&
          h.section
            .class("iw-rule-editor-result")
            .attr("aria-label", "Draft check results")
            .children(actions.results),
      ],
    );
    const pipeline = section(
      3,
      "Implement detection",
      "Optional. Configure a separate condition on incoming telemetry after adding reference SQL.",
      [
        h.label.class("iw-rule-editor-toggle").children(
          h.input
            .attr("type", "checkbox")
            .checked(draft.pipeline)
            .disabled(!referenceSql && !draft.pipeline)
            .on(
              "change",
              actions.change({ ...draft, pipeline: !draft.pipeline }),
            ),
          "Configure pipeline",
        ),
        !draft.pipeline &&
          workspace.rules.some(
            (rule) => rule.id === draft.id && rule.condition,
          ) &&
          h.p
            .class("wb-caption")
            .children(
              "This draft removes the pipeline condition. The published version continues to run until you publish a replacement.",
            ),
        ...(draft.pipeline
          ? [
              parents.length > 0 &&
                h.section.class("iw-history").children(
                  h.strong.children("All inherited conditions must match"),
                  parents.map((rule) =>
                    h.div.children(
                      h.strong.children(
                        rule.name,
                        !rule.condition
                          ? " (no pipeline)"
                          : rule.enabled
                            ? ""
                            : " (paused)",
                      ),
                      h.p.children(
                        rule.condition
                          ? describe(rule.condition)
                          : rule.description,
                      ),
                    ),
                  ),
                  h.div.children(
                    h.strong.children("Additional condition"),
                    h.p
                      .class("wb-caption")
                      .children(
                        `Use a signal from the same device within ${contextMinutes} minutes before or after the root event. Every parent needs an enabled pipeline for this branch to run.`,
                      ),
                  ),
                ),
              signal,
              ...(draft.signal === "Log"
                ? [
                    input("Log contains", draft.log, (log) =>
                      actions.change({ ...draft, log }),
                    ),
                    h.p
                      .class("wb-caption")
                      .children(
                        "Matches literal text anywhere in the line, ignoring case.",
                      ),
                  ]
                : [
                    h.div.class("iw-pair").children(
                      select(
                        "Condition",
                        comparisons,
                        draft.comparison,
                        (comparison) =>
                          actions.change({ ...draft, comparison }),
                        (value) => labels[value],
                      ),
                      input(
                        relative
                          ? "Change (%)"
                          : "Threshold (" + units[draft.signal].trim() + ")",
                        draft.value,
                        (value) => actions.change({ ...draft, value }),
                        true,
                      ),
                    ),
                    ...(relative
                      ? [
                          h.p
                            .class("wb-caption")
                            .children(
                              "Change is relative to the previous reading. A zero baseline cannot trigger this rule.",
                            ),
                        ]
                      : []),
                  ]),
              select("Severity", severities, draft.severity, (severity) =>
                actions.change({ ...draft, severity }),
              ),
              select(
                "Automatic resolution",
                ["", ...resolutions] as const,
                draft.autoResolve ?? "",
                (value) =>
                  actions.change({ ...draft, autoResolve: value || null }),
                (value) => value || "Leave open for triage",
              ),
              h.details
                .class("wb-caption")
                .children(
                  h.summary.children(
                    "Which rule sets severity and resolution?",
                  ),
                  h.p.children(
                    "A matching child takes precedence over its parent. Among matching leaves, the highest severity wins. Ties go to the deepest rule, then the first rule ID in ascending order.",
                  ),
                  h.p.children(
                    "Later evidence preserves a manually chosen status. It can raise a manually chosen severity.",
                  ),
                ),
            ]
          : []),
      ],
    );
    const liveContext = !published
      ? "No version has been published for this family."
      : !deployed?.condition
        ? `Family v${published.number} is published. This rule has no live pipeline.`
        : `Published v${published.number} · ${stored?.enabled ? "Enabled" : "Paused"} · ${describe(deployed.condition)}`;
    const validation =
      problem ?? (typeof condition === "string" ? condition : undefined);
    return h.section.class("iw-rule-editor").children(
      h.header
        .class("iw-rule-editor-heading")
        .children(
          h.div
            .class("iw-rule-editor-title")
            .children(
              h.h1.children(stored?.name ?? "New rule"),
              h.span
                .class("iw-rule-editor-version")
                .children(`Draft v${draftVersion}`),
            ),
          h.p.class("wb-caption").children(liveContext),
        ),
      h.div.class("iw-rule-editor-bar").children(
        h.p
          .class("wb-caption")
          .attr("role", "status")
          .children(
            validation ?? "Each save creates a draft for the whole family.",
          ),
        h.div.class("iw-rule-editor-actions").children(
          button(h, {
            label: "Cancel",
            onClick: actions.close,
            disabled: !!actions.saving,
          }),
          actions.preview &&
            button(h, {
              label: "Test draft",
              ...(test === undefined ? {} : { onClick: test }),
              busy: !!actions.checking,
              disabled: test === undefined,
            }),
          button(h, {
            label: "Save draft",
            variant: "primary",
            ...(save === undefined ? {} : { onClick: save }),
            busy: !!actions.saving,
            disabled: save === undefined,
          }),
        ),
      ),
      actions.stale &&
        h.p
          .class("iw-error", "iw-rule-editor-feedback")
          .attr("role", "alert")
          .children(
            "The rule family changed while this editor was open. Copy any edits you want to keep, then cancel and reopen the editor.",
          ),
      actions.error &&
        h.p
          .class("iw-error", "iw-rule-editor-feedback")
          .attr("role", "alert")
          .children(actions.error),
      h.div
        .class("iw-rule-editor-grid")
        .children(
          h.div.class("iw-rule-editor-column").children(definition, reference),
          pipeline,
        ),
    );
  }

  const sample = observation(draft);
  const hits =
    typeof sample === "string"
      ? []
      : affected(workspace, ingest(workspace, sample, actions.now));
  const count = new Set(hits.map((item) => item.ruleId)).size;
  const existing = new Set(workspace.incidents.map((item) => item.id));
  return frame(
    "Submit telemetry",
    `A sample can create or reclassify an incident. Even unmatched samples provide context for the same device for ${contextMinutes} minutes.`,
    "Submit telemetry",
    typeof sample === "string" ? undefined : actions.submit(sample),
    [
      h.div.class("iw-pair").children(
        input("Device", draft.device, (device) =>
          actions.change({ ...draft, device }),
        ),
        input("Software version (optional)", draft.version, (version) =>
          actions.change({ ...draft, version }),
        ),
      ),
      signal,
      ...(draft.signal === "Log"
        ? [
            field(
              h,
              "Log line",
              h.textarea
                .class("wb-input")
                .value(draft.log)
                .on("input", (e) => actions.change({ ...draft, log: e.value })),
            ),
          ]
        : [
            h.div.class("iw-pair").children(
              input(
                "Previous reading (" + units[draft.signal].trim() + ")",
                draft.previous,
                (previous) => actions.change({ ...draft, previous }),
                true,
              ),
              input(
                "Current reading (" + units[draft.signal].trim() + ")",
                draft.value,
                (value) => actions.change({ ...draft, value }),
                true,
              ),
            ),
          ]),
      h.div.attr("role", "status").children(
        typeof sample === "string"
          ? sample
          : hits.length === 0
            ? "No enabled rules match in a way that changes the inbox."
            : h.strong.children(
                count + (count === 1 ? " matching rule" : " matching rules"),
              ),
        hits.map((item) =>
          h.p
            .class("wb-caption")
            .children(
              existing.has(item.id)
                ? "Reclassify " + item.id + " as "
                : "Create ",
              item.title,
              " · ",
              item.severity,
              " · ",
              item.resolution
                ? "Resolved (" + item.resolution + ")"
                : item.status,
            ),
        ),
      ),
    ],
  );
}
