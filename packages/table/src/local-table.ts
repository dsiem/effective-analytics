import type { H } from "@effective-analytics/ui-controls";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { fieldById, Rule } from "./table-rule.js";
import { quickFilter } from "./quick-filter.js";
import { LocalTableData } from "./local-data.js";
import { resultFields, resultOrder } from "./local-rows.js";
import { emptyQuery, TableDraft, TableQuery } from "./table-controls.js";
import {
  interactiveTable,
  TableTools,
  defaultTableTools,
  resetTableResult,
} from "./interactive-table.js";

const RowLink = Schema.Struct({ href: Schema.String, label: Schema.String });
const Props = Schema.Struct({
  links: Schema.optionalKey(Schema.Array(Schema.NullOr(RowLink))),
  caption: Schema.String,
  compact: Schema.optionalKey(Schema.Boolean),
  ...LocalTableData.fields,
});
const Draft = Schema.Union([
  TableDraft,
  Schema.TaggedStruct("Quick", { rule: Rule }),
]);
const Message = UiSchema.TaggedEnum({
  Edit: { draft: Draft },
  Apply: { query: TableQuery },
  ChangeTools: { tools: TableTools },
});
const projections = new WeakMap<
  typeof Props.Type.rows,
  {
    columns: typeof Props.Type.columns;
    fields: ReturnType<typeof resultFields>;
    query: typeof TableQuery.Type;
    visible: number[];
  }
>();
function project(table: typeof Props.Type, query: typeof TableQuery.Type) {
  const { columns, rows } = table;
  const previous = projections.get(rows);
  const cached = previous?.columns === columns ? previous : undefined;
  if (cached?.query === query) return cached;
  const fields = cached?.fields ?? resultFields(table);
  const result = {
    columns,
    fields,
    query,
    visible: resultOrder(fields, query),
  };
  projections.set(rows, result);
  return result;
}
const Result = Html.component({
  name: "LocalResultTable",
  restore: false,
  props: Props,
  model: Schema.Struct({
    query: TableQuery,
    draft: Draft,
    tools: TableTools,
  }),
  message: Message,
}).make({
  init: () => ({ query: emptyQuery, draft: null, tools: defaultTableTools }),
  update: {
    Edit: ($, { draft }) => $.evolve({ draft }),
    ChangeTools: ($, { tools }) => $.evolve({ tools }),
    Apply: ($, { query }) =>
      $.evolve({ query, draft: null, tools: resetTableResult($.model.tools) }),
  },
  view: (h, { query, draft, tools }) => {
    const { caption, rows, links, compact = false, truncated } = h.props;
    const { fields, visible } = project(h.props, query);
    const apply = (query: typeof TableQuery.Type) => Message.Apply({ query });
    const controls = interactiveTable(h, visible, {
      compact,
      query,
      draft: draft?._tag === "Quick" ? null : draft,
      tools,
      change: (tools) => Message.ChangeTools({ tools }),
      edit: (draft) => Message.Edit({ draft }),
      apply,
      grid: { caption, key: String },
      ...(links && {
        actions: {
          label: "Details",
          cell: (i: number) => {
            const link = links[i];
            return link ? h.a.attr("href", link.href).children(link.label) : "";
          },
        },
      }),
      plainHeaders: rows.length < 2,
      columns: fields.map((field) => ({
        id: field.id,
        label: field.label,
        fields: [field],
        value: (i) => field.values[i] ?? null,
        text: (i) => field.values[i] ?? null,
      })),
      facetValues: (id, other) => {
        const { values } = fieldById(fields, id);
        return resultOrder(fields, other).map((i) => values[i] ?? null);
      },
      previewCount: (next) =>
        resultOrder(fields, { ...next, sorts: [] }).length +
        " of " +
        rows.length +
        " returned rows match",
    });
    const count = query.filters.length
      ? visible.length + " of " + rows.length
      : String(rows.length);
    const noun = rows.length === 1 ? " row" : " rows";
    const shortCount = (truncated ? "Partial · " : "") + count + noun;
    return h.div
      .attrs(controls.scope)
      .class(
        compact ? "wb-local-table wb-local-table-compact" : "wb-local-table",
      )
      .children(
        compact
          ? quickFilter(h, {
              caption,
              count: shortCount,
              fields,
              query,
              rule: draft?._tag === "Quick" ? draft.rule : null,
              edit: (rule) =>
                Message.Edit({ draft: rule && { _tag: "Quick", rule } }),
              apply,
            })
          : h.div.class("wb-panel-header").children(
              h.span
                .class("wb-panel-description")
                .attr("role", "status")
                .children(
                  count +
                    " returned" +
                    noun +
                    (truncated ? " · Partial result" : ""),
                ),
              ...(fields.length && rows.length ? [controls.buttons] : []),
            ),
        ...(compact ? [] : [controls.panel]),
        controls.body(
          query.filters.length && !visible.length
            ? [
                h.p
                  .class("wb-panel-header wb-panel-description")
                  .children("No returned rows match these filters."),
              ]
            : [],
        ),
      );
  },
});

export type LocalTableOptions = Omit<typeof Props.Type, "links"> & {
  readonly key?: string;
};

export type LocalRowOptions<Row> = Omit<LocalTableOptions, "rows"> & {
  readonly rows: readonly Row[];
  readonly cells: (row: Row) => LocalTableOptions["rows"][number];
  readonly link?: (row: Row) => typeof RowLink.Type | null;
};

/** Filters and sorts the supplied result. Change the key to reset its controls for new data. */
export function localTable<M, Row = never>(
  h: H<M>,
  options: LocalTableOptions | LocalRowOptions<Row>,
) {
  const { key: scope, ...data } = options;
  const key = JSON.stringify([scope, data.caption, data.columns]);
  if ("cells" in data) {
    const { rows, cells, link, ...props } = data;
    return Result(h, {
      key,
      props: {
        ...props,
        rows: rows.map(cells),
        ...(link && { links: rows.map(link) }),
      },
    });
  }
  return Result(h, { key, props: data });
}
