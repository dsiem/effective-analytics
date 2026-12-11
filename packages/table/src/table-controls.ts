import {
  selectField as select,
  selectOptions,
  icon,
  type H,
  type Child,
} from "@effective-analytics/ui-controls";
import {
  Rule,
  type TableField,
  multiple,
  unary,
  newRule,
  operators,
  ruleError,
  setRule,
} from "./table-rule.js";
import { tableDates } from "./table-dates.js";
import { formatValue as format, rangePicker } from "./table-distribution.js";
import { Popover, PopoverTrigger } from "effect/ui/kit";
import { Schema } from "effect";

export type { TableField } from "./table-rule.js";

const Orders = Schema.Array(
  Schema.Struct({
    field: Schema.String,
    direction: Schema.Literals(["asc", "desc"]),
  }),
);
const Match = Schema.Literals(["all", "any"]);
export const TableQuery = Schema.Struct({
  filters: Schema.Array(Rule),
  match: Match,
  sorts: Orders,
});
export const TableDraft = Schema.NullOr(
  Schema.Union([
    Schema.TaggedStruct("Filter", {
      triggerId: Schema.optionalKey(Schema.String),
      index: Schema.Int,
      rule: Rule,
      search: Schema.String,
      match: Match,
    }),
    Schema.TaggedStruct("Sort", {
      sorts: Orders,
      triggerId: Schema.optionalKey(Schema.String),
      preset: Schema.optionalKey(Schema.String),
    }),
  ]),
);
type Query = typeof TableQuery.Type;
type Draft = typeof TableDraft.Type;
type Filter = Extract<Draft, { _tag: "Filter" }>;
type Order = Query["sorts"][number];
export const emptyQuery: Query = { match: "all", filters: [], sorts: [] };
function direction(field: TableField, dir: Order["direction"]) {
  const labels = {
    number: ["Lowest first", "Highest first"],
    date: ["Earliest first", "Latest first"],
    text: ["A to Z", "Z to A"],
  };
  return labels[field.kind][dir === "asc" ? 0 : 1]!;
}
function initial(field: TableField): Order {
  return { field: field.id, direction: field.kind === "text" ? "asc" : "desc" };
}
function action<M>(
  h: H<M>,
  label: string,
  message: M,
  shape: Parameters<typeof icon>[1],
) {
  return h.button
    .attr("type", "button")
    .class("wb-tq-icon")
    .attr("aria-label", label)
    .attr("title", label)
    .on("click", message)
    .children(icon(h, shape));
}
function choices<M>(
  h: H<M>,
  field: TableField,
  d: Filter,
  edit: (draft: Draft) => M,
) {
  // The matching predicate ignores case, so the counts and selected values must too.
  const counts = new Map<string, { value: string; count: number }>();
  for (const value of field.values) {
    if (!value) continue;
    const key = value.toLowerCase();
    const existing = counts.get(key);
    if (existing) existing.count++;
    else counts.set(key, { value, count: 1 });
  }
  const selected = d.rule.values;
  const picked = new Set(selected.map((v) => v.toLowerCase()));
  const term = d.search.trim();
  const needle = term.toLowerCase();
  const found = [...counts]
    .filter(([key]) => key.includes(needle) && !picked.has(key))
    .map(([, entry]) => entry)
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  const set = (values: readonly string[]) =>
    edit({ ...d, search: "", rule: { ...d.rule, values } });
  const add = (v: string, count?: number) =>
    h.button
      .attr("type", "button")
      .class("wb-tq-choice")
      .on("click", set([...selected, v]))
      .children(v, h.span.children(count?.toLocaleString() ?? "Add"));
  return h.div.class("wb-tq-values").children(
    selected.map((v) =>
      h.button
        .attr("type", "button")
        .class("wb-tq-picked")
        .attr("aria-label", "Remove " + v)
        .on("click", set(selected.filter((x) => x !== v)))
        .children(v, icon(h, "x")),
    ),
    h.input
      .class("wb-input")
      .attr("aria-label", "Find or enter a value")
      .attr("placeholder", "Find or enter a value…")
      .value(d.search)
      .on("input", (e) => edit({ ...d, search: e.value })),
    h.div.class("wb-tq-options").children(
      ...(term && !counts.has(needle) && !picked.has(needle)
        ? [add(term)]
        : []),
      found.slice(0, 30).map(({ value, count }) => add(value, count)),
    ),
    h.small.children(
      found.length > 30
        ? "Top 30 matches in loaded rows. Type to narrow."
        : "Counts reflect loaded rows. Select one or more values.",
    ),
  );
}
const fieldOptions = (fields: readonly TableField[]) =>
  fields.map((field) => [field.id, field.label] as const);
function filterEditor<M>(
  h: H<M>,
  fields: readonly TableField[],
  field: TableField,
  d: Filter,
  edit: (draft: Draft) => M,
  showMatch: boolean,
  fixedField: boolean,
) {
  const { rule } = d;
  const change = (next: typeof Rule.Type) =>
    edit({
      ...d,
      rule: rule.disabled ? { ...next, disabled: true } : next,
      search: "",
    });
  const distribution =
    field.kind !== "text" && !unary(rule.op)
      ? [
          rangePicker(
            h,
            field,
            rule.op === "between" || rule.op === "eq" ? rule.values : [],
            (values) =>
              change({
                field: field.id,
                op: values.length === 1 ? "eq" : "between",
                values,
              }),
          ),
        ]
      : [];
  return [
    ...(fixedField ? distribution : []),
    h.div.class("wb-tq-line").children(
      ...(fixedField
        ? []
        : [
            selectOptions(
              h,
              "Filter column",
              field.id,
              fieldOptions(fields),
              (id) => change(newRule(fields.find((f) => f.id === id)!)),
            ),
          ]),
      select(
        h,
        "Condition",
        rule.op,
        operators(field),
        (op) => change(newRule(field, op)),
        { key: fixedField ? "facet-condition" : "filter-condition" },
      ),
      ...(multiple(rule.op)
        ? []
        : field.kind === "date"
          ? tableDates(
              h,
              fixedField ? "facet-date" : "filter-date",
              field,
              rule.values,
              (values) => change({ ...rule, values }),
            )
          : rule.values.map((value, i) => {
              const label =
                rule.op === "between" ? (i ? "Through" : "From") : "Value";
              const compact = fixedField && rule.op !== "between";
              const currency = field.unit === "$";
              const showUnit = currency || (fixedField && !compact);
              const caption =
                label + (showUnit && field.unit ? " (" + field.unit + ")" : "");
              return h.label.children(
                compact ? (currency ? "$" : "") : caption,
                h.input
                  .class("wb-input")
                  .attr("type", field.kind)
                  .attr("step", field.kind === "number" ? "any" : undefined)
                  .attr("aria-label", label)
                  .attr("placeholder", compact ? label : undefined)
                  .value(value)
                  .on("input", (e) =>
                    change({ ...rule, values: rule.values.with(i, e.value) }),
                  ),
                showUnit ? "" : (field.unit ?? ""),
              );
            })),
    ),
    ...(multiple(rule.op) ? [choices(h, field, d, edit)] : []),
    ...(fixedField ? [] : distribution),
    ...(showMatch
      ? [
          h.div.class("wb-tq-match").children(
            "Combine filters",
            select(
              h,
              "Match filters",
              d.match,
              { all: "Match all", any: "Match any" },
              (match) => edit({ ...d, match }),
              { key: fixedField ? "facet-match" : "filter-match" },
            ),
          ),
        ]
      : []),
  ];
}
function sortEditor<M>(
  h: H<M>,
  fields: readonly TableField[],
  draft: Extract<Draft, { _tag: "Sort" }>,
  edit: (draft: Draft) => M,
) {
  const orders = draft.sorts;
  const set = (sorts: Query["sorts"]) => edit({ ...draft, sorts });
  const unused = fields.filter((f) => !orders.some((o) => o.field === f.id));
  return [
    ...orders.map((order, i) => {
      const field = fields.find((f) => f.id === order.field)!;
      const up = i ? orders.with(i - 1, order).with(i, orders[i - 1]!) : orders;
      return h.div.class("wb-tq-line wb-tq-sort-row").children(
        h.span.class("wb-tq-rank").children(String(i + 1)),
        selectOptions(
          h,
          "Sort column " + (i + 1),
          field.id,
          fieldOptions([field, ...unused]),
          (id) =>
            set(orders.with(i, initial(fields.find((f) => f.id === id)!))),
        ),
        select(
          h,
          "Direction " + (i + 1),
          order.direction,
          { asc: direction(field, "asc"), desc: direction(field, "desc") },
          (dir) =>
            set(
              orders.with(i, {
                ...order,
                direction: dir,
              }),
            ),
        ),
        action(h, "Move " + field.label + " up", set(up), "arrow-up").disabled(
          i === 0,
        ),
        action(
          h,
          "Remove " + field.label + " sort",
          set(orders.filter((_, j) => i !== j)),
          "x",
        ),
      );
    }),
    h.div
      .key("sort-actions")
      .class("wb-tq-line")
      .children(
        ...(unused.length
          ? [
              h.button
                .attr("type", "button")
                .class("wb-btn wb-btn-outline")
                .on("click", set([...orders, initial(unused[0]!)]))
                .children(icon(h, "plus"), "Add sort"),
            ]
          : []),
        ...(orders.length
          ? [
              h.button
                .attr("type", "button")
                .class("wb-btn wb-btn-ghost wb-btn-small")
                .on("click", set([]))
                .children("Clear custom sort"),
            ]
          : []),
      ),
  ];
}

export interface TableControlOptions<M> {
  readonly fields: readonly TableField[];
  readonly query: Query;
  readonly draft: Draft;
  readonly edit: (draft: Draft) => M;
  readonly apply: (query: Query, preset?: string) => M;
  readonly sortExtra?: Child<M>;
  readonly validate?: (query: Query) => string | undefined;
  readonly fallback?: Order;
  readonly maxFilters?: number;
  readonly previewCount?: (query: Query) => string;
  /** The full keyboard controls in the toolbar can replace duplicate stops in wide virtual grids. */
  readonly skipHeaderTabStops?: boolean;
}

export function tableControls<M>(
  h: H<M>,
  options: TableControlOptions<M> & {
    readonly exploreField?: (id: string) => M;
  },
) {
  const { fields, query, draft, edit, apply, fallback } = options;
  const field = (id: string) => fields.find((f) => f.id === id)!;
  const orders = query.sorts.length ? query.sorts : fallback ? [fallback] : [];
  const canAdd =
    !!fields.length && query.filters.length < (options.maxFilters ?? Infinity);
  const popupId = h.id("table-editor");
  const addId = h.id("add-filter");
  const sortId = h.id("sort-order");
  const chipId = (i: number) => h.id("filter-chip", i);
  const headerId = (id: string) => h.id("filter-heading", id);
  function open(triggerId: string | null) {
    if (!triggerId) return undefined;
    if (triggerId === sortId)
      return edit({
        _tag: "Sort",
        triggerId,
        sorts: options.sortExtra
          ? query.sorts
          : orders.length
            ? orders
            : fields.length
              ? [initial(fields[0]!)]
              : [],
      });
    const column =
      triggerId === addId
        ? fields[0]
        : fields.find((f) => headerId(f.id) === triggerId);
    const existing =
      triggerId === addId
        ? -1
        : query.filters.findIndex((r, i) =>
            column
              ? r.field === column.id && !r.disabled
              : chipId(i) === triggerId,
          );
    const rule = query.filters[existing] ?? (column && newRule(column));
    if (!rule) return undefined;
    return edit({
      _tag: "Filter",
      triggerId,
      index: existing < 0 ? query.filters.length : existing,
      rule,
      match: query.match,
      search: "",
    });
  }
  const trigger = (id: string, disabled = false) =>
    PopoverTrigger(h, {
      element: h.button.id(id),
      props: { popupId, open: draft?.triggerId === id, disabled },
    });
  const buttons = h.div.class("wb-tq-buttons").children(
    trigger(addId, !canAdd)
      .class("wb-btn wb-btn-outline")
      .children(icon(h, "filter"), "Filter"),
    trigger(sortId, !fields.length)
      .class("wb-btn wb-btn-outline")
      .attr("aria-label", "Sort order")
      .attr(
        "title",
        query.sorts.length
          ? query.sorts
              .map(
                (s) =>
                  field(s.field).label +
                  " · " +
                  direction(field(s.field), s.direction),
              )
              .join(", ")
          : "Edit sort order and priority",
      )
      .children(
        icon(h, "arrow-down-up"),
        "Sort",
        query.sorts.length ? " · " + query.sorts.length : "",
      ),
  );
  function editor(
    d: NonNullable<Draft>,
    dock?: { field: TableField; edit: (draft: Draft) => M },
  ): Child<M> {
    const edit = dock?.edit ?? options.edit;
    const filter = d._tag === "Filter";
    const next: Query = filter
      ? {
          ...query,
          match: d.match,
          filters: setRule(query.filters, d.index, d.rule),
        }
      : { ...query, sorts: d.sorts };
    const limitError =
      next.filters.length > (options.maxFilters ?? Infinity)
        ? "Remove a filter to add another."
        : undefined;
    const error =
      limitError ??
      (filter
        ? ruleError(dock?.field ?? field(d.rule.field), d.rule)
        : undefined) ??
      options.validate?.(next);
    const untouched =
      filter && !unary(d.rule.op) && !d.rule.values.some(Boolean);
    const feedback = untouched
      ? (limitError ?? "")
      : (error ??
        (filter ? options.previewCount?.(next) : undefined) ??
        (filter && d.rule.op === "between" ? "Both bounds are included." : ""));
    const cancel = edit(null);
    const form = h.form.key(d._tag);
    return form
      .class("wb-tq-editor")
      .attr("aria-label", filter ? "Edit filter" : "Edit sort order")
      .on(
        "submit",
        () => (error ? undefined : apply(next, filter ? undefined : d.preset)),
        {
          preventDefault: true,
        },
      )
      .children(
        ...(filter
          ? filterEditor(
              h,
              fields,
              dock?.field ?? field(d.rule.field),
              d,
              edit,
              query.filters.length === 1 && next.filters.length === 2,
              !!dock,
            )
          : sortEditor(h, fields, d, edit)),
        ...(!filter && options.sortExtra ? [options.sortExtra] : []),
        h.div
          .key("editor-footer")
          .class("wb-tq-footer")
          .children(
            h.small.attr("role", "status").children(feedback),
            h.button
              .attr("type", "button")
              .class("wb-btn wb-btn-ghost")
              .on("click", cancel)
              .children(dock ? "Revert" : "Cancel"),
            h.button
              .attr("type", "submit")
              .class("wb-btn wb-btn-primary")
              .disabled(!!error)
              .children(
                filter
                  ? d.rule.disabled
                    ? "Save paused filter"
                    : "Apply filter"
                  : "Apply sort",
              ),
          ),
      );
  }
  const chips: Child<M>[] = [];
  if (query.filters.length > 1)
    chips.push(
      select(
        h,
        "Match filters",
        query.match,
        { all: "Match all", any: "Match any" },
        (match) => apply({ ...query, match }),
      ),
    );
  query.filters.forEach((rule, i) => {
    const f = field(rule.field);
    const operator =
      rule.values.length === 1 && multiple(rule.op)
        ? rule.op === "in"
          ? "is"
          : "is not"
        : operators(f)[rule.op];
    const summary =
      f.label +
      " " +
      operator +
      (rule.values.length
        ? " " +
          rule.values
            .map((v) => format(f, v))
            .join(rule.op === "between" ? " and " : ", ")
        : "");
    const toggled: Query = {
      ...query,
      filters: query.filters.with(
        i,
        rule.disabled
          ? { field: rule.field, op: rule.op, values: rule.values }
          : { ...rule, disabled: true },
      ),
    };
    const toggleLabel = (rule.disabled ? "Resume " : "Pause ") + summary;
    const toggleError = options.validate?.(toggled);
    chips.push(
      h.span
        .class("wb-tq-chip")
        .attr("data-paused", rule.disabled ? "" : undefined)
        .children(
          trigger(chipId(i))
            .attr("title", rule.disabled ? "Paused · " + summary : summary)
            .children(rule.disabled ? "Paused · " + summary : summary),
          action(
            h,
            toggleLabel,
            apply(toggled),
            rule.disabled ? "play" : "pause",
          )
            .attr("title", toggleError ?? toggleLabel)
            .disabled(!!toggleError),
          action(
            h,
            "Remove " + summary,
            apply({
              ...query,
              filters: query.filters.filter((_, j) => j !== i),
            }),
            "x",
          ),
        ),
    );
  });
  const panel = h.div.class("wb-tq-panel").children(
    ...(chips.length
      ? [
          h.div
            .class("wb-tq-chips")
            .children(
              chips,
              h.button
                .attr("type", "button")
                .class("wb-tq-clear")
                .on("click", apply(emptyQuery))
                .children("Reset"),
            ),
        ]
      : []),
    Popover(h, {
      key: "table-editor",
      props: {
        id: popupId,
        open: !!draft,
        triggerId: draft?.triggerId ?? null,
        modal: false,
        positionMethod: "fixed",
        align: "start",
        sideOffset: 7,
        collisionPadding: 12,
      },
      onEmit: {
        RequestedOpen: ({ triggerId }) => open(triggerId),
        RequestedClose: () => edit(null),
        Settled: () => undefined,
      },
      view: (popup) =>
        h.div
          .class("wb-tq-host")
          .children(
            popup
              .portal(h.div)
              ?.children(
                popup
                  .positioner(h.div)
                  .children(
                    popup
                      .popup(
                        h.div
                          .class("wb-tq-popover")
                          .attr(
                            "aria-label",
                            draft?._tag === "Sort"
                              ? "Sort rows"
                              : "Filter rows",
                          ),
                      )
                      .children(...(draft ? [editor(draft)] : [])),
                  ),
              ),
          ),
    }),
  );
  const ariaSort = (id: string): "ascending" | "descending" | undefined =>
    orders[0]?.field === id
      ? orders[0].direction === "asc"
        ? "ascending"
        : "descending"
      : undefined;
  function header(id: string, display?: string, sortOnly = false): Child<M> {
    const f = field(id);
    const i = orders.findIndex((o) => o.field === id);
    const current = orders[i];
    const first = initial(f);
    const next: Order[] = !current
      ? [first]
      : current.direction === first.direction
        ? [
            {
              field: id,
              direction: current.direction === "asc" ? "desc" : "asc",
            },
          ]
        : [];
    const active = query.filters.findIndex(
      (r) => r.field === id && !r.disabled,
    );
    const title = next[0]
      ? "Sort by " + f.label + " · " + direction(f, next[0].direction)
      : "Restore default order";
    return h.span.class("wb-tq-head").children(
      h.button
        .attr("type", "button")
        .attr(
          "aria-label",
          "Sort by " +
            f.label +
            (current
              ? ", " + direction(f, current.direction) + ", priority " + (i + 1)
              : ""),
        )
        .attr("title", title)
        .attr("tabindex", options.skipHeaderTabStops ? "-1" : undefined)
        .on("click", () => {
          const proposed = { ...query, sorts: next };
          return options.validate?.(proposed)
            ? edit({ _tag: "Sort", triggerId: sortId, sorts: next })
            : apply(proposed);
        })
        .children(
          display ?? f.label,
          ...(current
            ? [
                h.span.attr(
                  "data-order",
                  (current.direction === "asc" ? "↑" : "↓") +
                    (orders.length > 1 ? String(i + 1) : ""),
                ),
              ]
            : []),
        ),
      ...(sortOnly
        ? []
        : [
            (options.exploreField
              ? h.button
                  .attr("type", "button")
                  .on("click", options.exploreField(id))
              : trigger(headerId(id), active < 0 && !canAdd)
            )
              .class("wb-tq-icon")
              .attr("aria-label", "Filter " + f.label)
              .attr("title", "Filter " + f.label)
              .attr("tabindex", options.skipHeaderTabStops ? "-1" : undefined)
              .attr("data-active", active >= 0 ? "" : undefined)
              .children(icon(h, "filter")),
          ]),
    );
  }
  return {
    buttons,
    panel,
    header,
    ariaSort,
    facetEditor: (d: Filter, field: TableField, edit: (draft: Draft) => M) =>
      editor(d, { field, edit }),
  };
}
