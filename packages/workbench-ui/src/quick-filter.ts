import { icon } from "./frame/icons.js";
import type { H } from "./primitives.js";
import {
  newRule,
  ruleError,
  type TableDraft,
  type TableField,
  type TableQuery,
} from "./table-controls.js";
import { tableDates } from "./table-dates.js";
import { focusTools } from "./table-focus.js";
import { tableSelect } from "./table-select.js";

type Query = typeof TableQuery.Type;
type Draft = typeof TableDraft.Type;
type Rule = Query["filters"][number];

// The inline editor handles one value. Ranges, sets and combinations stay
// intact when returning from the full table and can be edited there.
function conditions(field: TableField): Record<string, string> {
  return {
    ...(field.kind === "text"
      ? {
          contains: "contains",
          startsWith: "starts with",
          in: "is",
          notIn: "is not",
        }
      : { gte: "≥", lte: "≤", eq: "=", neq: "≠", gt: ">", lt: "<" }),
    ...(field.nullable ? { empty: "empty", notEmpty: "not empty" } : {}),
  };
}

function firstRule(field: TableField) {
  return newRule(
    field,
    { text: "contains", number: "gte", date: "eq" }[field.kind],
  );
}

export function quickFilter<M>(
  h: H<M>,
  options: {
    readonly caption: string;
    readonly count: string;
    readonly fields: readonly TableField[];
    readonly query: Query;
    readonly draft: Draft;
    readonly edit: (draft: Draft) => M;
    readonly apply: (query: Query) => M;
  },
) {
  const { caption, count, fields, query, draft, edit, apply } = options;
  const fieldFor = (id: string) => fields.find((f) => f.id === id)!;
  const cancel = edit(null);
  const dismiss = (label: string, message: M) =>
    h.button
      .attr("type", "button")
      .class("wb-btn wb-btn-ghost wb-tq-icon")
      .attr("aria-label", label)
      .attr("title", label)
      .on("click", message)
      .children(icon(h, "x"));
  if (draft?._tag === "Filter" && !draft.triggerId) {
    const { rule } = draft;
    const field = fieldFor(rule.field);
    const change = (rule: Rule) => edit({ ...draft, rule });
    const set = (values: string[]) => change({ ...rule, values });
    const error = ruleError(field, rule);
    return h.form
      .class("wb-quick-editor")
      .attr("aria-label", "Edit filter")
      .onMount(focusTools(cancel))
      .on(
        "submit",
        () => (error ? undefined : apply({ ...query, filters: [rule] })),
        { preventDefault: true },
      )
      .children(
        tableSelect(
          h,
          "Filter column",
          field.id,
          Object.fromEntries(fields.map((f) => [f.id, f.label])),
          (id) => change(firstRule(fieldFor(id))),
        ),
        tableSelect(h, "Condition", rule.op, conditions(field), (op) =>
          change(newRule(field, op)),
        ),
        ...(rule.op === "empty" || rule.op === "notEmpty"
          ? []
          : field.kind === "date"
            ? tableDates(h, "quick-date", field, rule.values, set)
            : [
                h.input
                  .class("wb-input")
                  .attr("aria-label", "Value")
                  .attr("placeholder", "Value")
                  .attr("type", field.kind)
                  .attr("step", field.kind === "number" ? "any" : undefined)
                  .value(rule.values[0] ?? "")
                  .on("input", (e) => set([e.value])),
              ]),
        h.button
          .attr("type", "submit")
          .class("wb-btn wb-btn-primary wb-btn-small")
          .disabled(!!error)
          .attr("title", error ?? "Filter this answer only")
          .children("Apply"),
        dismiss("Cancel filter", cancel),
      );
  }
  const active = query.filters[0];
  const start = (rule: Rule) =>
    edit({ _tag: "Filter", index: 0, match: query.match, rule, search: "" });
  const status = h.span
    .class("wb-quick-count")
    .attr("role", "status")
    .attr(
      "title",
      "Filters and sorting apply only to the rows returned in this answer.",
    )
    .children(count);
  const heading = h.div.class("wb-quick-heading");
  if (!active)
    return heading.children(
      h.strong.attr("title", caption).children(caption),
      status,
      ...(fields[0]?.values.length
        ? [
            h.button
              .attr("type", "button")
              .class("wb-btn wb-btn-ghost wb-btn-small")
              .attr("title", "Filter this answer only")
              .on("click", start(firstRule(fields[0])))
              .children(icon(h, "filter"), "Filter"),
          ]
        : []),
    );
  const field = fieldFor(active.field);
  const op = conditions(field)[active.op];
  const simple =
    query.filters.length === 1 &&
    !active.disabled &&
    !!op &&
    active.values.length <= 1;
  const summary = [field.label, op, ...active.values].join(" ");
  const paused = query.filters.filter((r) => r.disabled).length;
  const description =
    query.filters.length +
    (query.filters.length === 1 ? " filter" : " filters") +
    (paused ? " · " + paused + " paused" : "");
  return heading.children(
    simple
      ? h.button
          .attr("type", "button")
          .class("wb-quick-rule")
          .attr("title", summary)
          .on("click", start(active))
          .children(summary)
      : h.span
          .class("wb-quick-rule")
          .attr(
            "title",
            "Open the result in the workspace to edit " + description,
          )
          .children(description),
    dismiss("Clear answer filters", apply({ ...query, filters: [] })),
    status,
  );
}
