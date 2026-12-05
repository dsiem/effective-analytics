import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import type { H } from "./primitives.js";
import { resultFields, resultOrder } from "./local-rows.js";
import { emptyQuery, TableDraft, TableQuery } from "./table-controls.js";
import {
  interactiveTable,
  TableTools,
  defaultTableTools,
  resetTableResult,
} from "./interactive-table.js";

const Props = Schema.Struct({
  caption: Schema.String,
  columns: Schema.Array(Schema.String),
  rows: Schema.Array(Schema.Array(Schema.NullOr(Schema.String))),
});
const Message = UiSchema.TaggedEnum({
  Edit: { draft: TableDraft },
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
function project(
  { columns, rows }: typeof Props.Type,
  query: typeof TableQuery.Type,
) {
  const previous = projections.get(rows);
  const cached = previous?.columns === columns ? previous : undefined;
  if (cached?.query === query) return cached;
  const fields = cached?.fields ?? resultFields(columns, rows);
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
    draft: TableDraft,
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
    const { caption, rows } = h.props;
    const { fields, visible } = project(h.props, query);
    const controls = interactiveTable(h, visible, {
      fields,
      query,
      draft,
      tools,
      change: (tools) => Message.ChangeTools({ tools }),
      edit: (draft) => Message.Edit({ draft }),
      apply: (query) => Message.Apply({ query }),
      grid: { caption, key: String },
      plainHeaders: rows.length < 2,
      columns: fields.map((field) => ({
        id: field.id,
        label: field.label,
        fields: [field],
        value: (i) => field.values[i] ?? null,
        text: (i) => field.values[i] ?? null,
      })),
      facetValues: (id, other) =>
        resultOrder(fields, other).map(
          (i) => fields[Number(id)]!.values[i] ?? null,
        ),
      previewCount: (next) =>
        resultOrder(fields, { ...next, sorts: [] }).length +
        " of " +
        rows.length +
        " returned rows match",
    });
    const count = query.filters.length
      ? visible.length + " of " + rows.length
      : String(rows.length);
    return h.div.class("wb-local-table").children(
      h.div.class("wb-panel-header").children(
        h.span
          .class("wb-panel-description")
          .attr("role", "status")
          .children(
            count + " returned " + (rows.length === 1 ? "row" : "rows"),
          ),
        ...(fields.length && rows.length ? [controls.buttons] : []),
      ),
      controls.panel,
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

/** Filters and sorts the supplied result only. Change the key when replacing the result to reset its controls. */
export function localTable<M>(
  h: H<M>,
  { key, ...props }: typeof Props.Type & { readonly key?: string },
) {
  return Result(h, {
    key: JSON.stringify([key, props.caption, props.columns]),
    props,
  });
}
