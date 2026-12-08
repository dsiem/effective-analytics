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
  type Observation,
  type Rule,
  type Workspace,
} from "./domain";
import { field, select as dropdown } from "./ui";

const signals = [...metrics, "Log"] as const;
export const Draft = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("rule"),
    id: Schema.String,
    name: Schema.String,
    description: Schema.String,
    referenceSql: Schema.String,
    parentId: Schema.NullOr(Schema.String),
    autoResolve: Schema.NullOr(Resolution),
    severity: Severity,
  }),
  Schema.Struct({
    kind: Schema.Literal("observation"),
    signal: Schema.Literals(signals),
    value: Schema.String,
    log: Schema.String,
    device: Schema.String,
    version: Schema.String,
    previous: Schema.String,
  }),
]);
export type Draft = typeof Draft.Type;

export function newRule(rule?: Rule, parentId?: string): Draft {
  return {
    kind: "rule",
    id: rule?.id ?? "",
    name: rule?.name ?? "",
    description: rule?.description ?? "",
    referenceSql: rule?.referenceSql ?? "",
    parentId: rule ? rule.parentId : parentId || null,
    autoResolve: rule?.autoResolve ?? null,
    severity: rule?.severity ?? "Medium",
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
    const problem = duplicate
      ? "Another rule already uses this name."
      : !description
        ? "Describe the event or sequence of events."
        : parentMissing
          ? "Choose an existing parent rule."
          : undefined;
    const stored = workspace.rules.find((rule) => rule.id === draft.id);
    const history = versions(workspace, draft.id || draft.parentId || "");
    const published = history.findLast((version) => version.published);
    const deployed = published?.rules.find((rule) => rule.id === draft.id);
    const draftVersion = (history.at(-1)?.number ?? 0) + 1;
    const condition = referenceSql ? (stored?.condition ?? null) : null;
    const validRule: Rule | undefined = !problem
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
      number: number | null,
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
              number !== null &&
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
      "Define which observations count",
      "Optional. Write one read-only PostgreSQL query that returns each opening observation id once. Include any inherited conditions.",
      [
        field(
          h,
          "Reference SQL",
          h.textarea
            .class("wb-input")
            .attr("rows", "10")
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
    const policy = section(
      null,
      "Incident policy",
      "Set the severity and resolution for observations selected by this rule.",
      [
        select("Severity", severities, draft.severity, (severity) =>
          actions.change({ ...draft, severity }),
        ),
        select(
          "Automatic resolution",
          ["", ...resolutions] as const,
          draft.autoResolve ?? "",
          (value) => actions.change({ ...draft, autoResolve: value || null }),
          (value) => value || "Leave open for triage",
        ),
        h.details
          .class("wb-caption")
          .children(
            h.summary.children("Which rule sets severity and resolution?"),
            h.p.children(
              "A matching child takes precedence over its parent. Among matching leaves, the highest severity wins. Ties go to the deepest rule, then the first rule ID in ascending order.",
            ),
            h.p.children(
              "Later evidence preserves a manually chosen status. It can raise a manually chosen severity.",
            ),
          ),
      ],
    );
    const handoff = h.aside
      .class("iw-rule-editor-handoff")
      .children(
        h.h2.children("Engineering handoff"),
        h.p.children(
          "After publication, an engineer implements the rule in an external job. Open Pipeline to test the job against the reference SQL and record the deployed release.",
        ),
        stored?.condition &&
          h.div
            .class("iw-rule-editor-demo-condition")
            .children(
              h.strong.children("Built-in demo condition"),
              h.p.children(describe(stored.condition)),
              h.p
                .class("wb-caption")
                .children(
                  referenceSql
                    ? "This condition stays fixed when you edit the SQL. Use Test draft to compare their matches."
                    : "Saving without reference SQL removes this demo condition from the draft.",
                ),
            ),
      );
    const liveContext = !published
      ? "No version has been published for this family."
      : !deployed
        ? `Family v${published.number} is published. This rule is new to the family.`
        : deployed.condition
          ? `Published v${published.number} · Demo detection ${stored?.enabled ? "enabled" : "paused"}`
          : `Published v${published.number}`;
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
            problem ?? "Each save creates a draft for the whole family.",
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
          h.div.class("iw-rule-editor-column").children(policy, handoff),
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
    `The local demo can create or reclassify an incident. Even unmatched samples provide context for the same device for ${contextMinutes} minutes.`,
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
      select("Signal", signals, draft.signal, (signal) =>
        actions.change({ ...draft, signal }),
      ),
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
            ? "No enabled demo rules change the inbox."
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
