import { Effect, Schema, Stream } from "effect";
import { Mount } from "effect/ui";
import { tableSelect } from "./table-select.js";
import { focusTools, revealField } from "./table-focus.js";
import { icon } from "./frame/icons.js";
import type { Child, H } from "./primitives.js";
import { newRule } from "./table-rule.js";
import {
  TableDraft,
  type TableField,
  type TableQuery,
  type tableControls,
} from "./table-controls.js";

// Inline-size containment around virtual rows makes WebKit reset page
// scrolling when the row window moves. Measure the available width instead.
export const TableLayout = Mount.makeStream(
  "TableLayout",
  {},
  (layout: HTMLDivElement) =>
    Stream.callback<never>(() =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const observer = new ResizeObserver(([entry]) => {
            if (!entry) return;
            const rem = parseFloat(
              getComputedStyle(layout.ownerDocument.documentElement).fontSize,
            );
            layout.toggleAttribute(
              "data-wide",
              entry.contentRect.width >= 53 * rem,
            );
          });
          observer.observe(layout);
          return observer;
        }),
        (observer) => Effect.sync(() => observer.disconnect()),
      ).pipe(Effect.asVoid),
    ),
);

export const Inspector = Schema.NullOr(
  Schema.Struct({
    _tag: Schema.Literals(["Columns", "Explore"]),
    field: Schema.NullOr(Schema.String),
    draft: TableDraft,
  }),
);
type Inspector = typeof Inspector.Type;
type Query = typeof TableQuery.Type;
export function explorePanel<M>(
  h: H<M>,
  options: {
    inspector: Inspector;
    change: (panel: Inspector) => M;
    fields: readonly TableField[];
    query: Query;
    columns: Child<M>;
    values: (field: string, otherRules: Query) => TableField["values"];
    editor: ReturnType<typeof tableControls<M>>["facetEditor"];
    remote: boolean;
  },
) {
  const { inspector, change, fields, query } = options;
  const explore = (
    field: string | null,
    draft: typeof TableDraft.Type = null,
  ): Inspector => ({ _tag: "Explore", field, draft });
  const initial =
    fields.find((f) => f.unit === "$") ??
    fields.find((f) => f.kind === "number") ??
    fields[0];
  const open = explore(initial?.id ?? null);
  const close = change(null);
  const button = h.button
    .attr("type", "button")
    .class("wb-btn wb-btn-outline wb-explore-trigger")
    .attr("aria-expanded", inspector ? "true" : "false")
    .attr("title", "Explore values and manage columns")
    .on("click", inspector ? close : change(open))
    .children(icon(h, "panel-right"), "Explore");
  function facet(f: TableField, current: NonNullable<Inspector>) {
    const rules = query.filters.filter((r) => r.field === f.id && !r.disabled);
    const filters = query.filters.filter(
      (r) => r.field !== f.id && !r.disabled,
    );
    const values = options.values(f.id, {
      match: query.match,
      filters,
      sorts: [],
    });
    const existing = rules[0];
    const draft =
      current.draft?._tag === "Filter" && current.draft.rule.field === f.id
        ? current.draft
        : {
            _tag: "Filter" as const,
            match: query.match,
            search: "",
            index: existing
              ? query.filters.indexOf(existing)
              : query.filters.length,
            rule: existing ?? newRule(f),
          };
    const empty = values.filter((v) => v === null || v === "").length;
    const scope = filters.length
      ? " matching " +
        (query.match === "all" ? "all" : "any") +
        " other active filters"
      : "";
    return h.div
      .key(f.id)
      .class("wb-facet-body wb-tq-panel")
      .onMount(revealField())
      .children(
        tableSelect(
          h,
          "Explore column",
          f.id,
          Object.fromEntries(fields.map((field) => [field.id, field.label])),
          (id) => change(id === f.id ? current : explore(id)),
        ),
        h.p
          .class("wb-facet-count")
          .children(
            values.length.toLocaleString() +
              (values.length === 1 ? " loaded row" : " loaded rows") +
              scope +
              (empty ? " · " + empty.toLocaleString() + " empty" : ""),
          ),
        ...(rules.length > 1
          ? [
              h.small.children(
                "Editing the first active rule. Use the chips to edit the others.",
              ),
            ]
          : []),
        options.editor(draft, { ...f, values }, (next) =>
          change(explore(f.id, next)),
        ),
        ...(options.remote && query.filters.some((r) => !r.disabled)
          ? [
              h.p
                .class("wb-facet-note")
                .children(
                  "Pause a filter to include values outside this result.",
                ),
            ]
          : []),
      );
  }
  const selected = fields.find((f) => f.id === inspector?.field) ?? initial;
  const panel = inspector
    ? h.div.class("wb-inspector-rail").children(
        h.aside
          .key("table-inspector")
          .class("wb-table-inspector")
          .attr("aria-label", "Table tools")
          .onMount(focusTools(close))
          .children(
            h.div.class("wb-inspector-tabs").children(
              (["Explore", "Columns"] as const).map((_tag) =>
                h.button
                  .attr("type", "button")
                  .attr(
                    "aria-pressed",
                    inspector._tag === _tag ? "true" : "false",
                  )
                  .on("click", change({ ...inspector, _tag }))
                  .children(_tag === "Explore" ? "Values" : "Columns"),
              ),
              h.button
                .attr("type", "button")
                .attr("aria-label", "Close table tools")
                .on("click", close)
                .children(icon(h, "x")),
            ),
            h.div
              .key(inspector._tag)
              .class("wb-inspector-body")
              .children(
                ...(inspector._tag === "Columns"
                  ? [options.columns]
                  : selected
                    ? [facet(selected, inspector)]
                    : []),
              ),
          ),
      )
    : undefined;
  return { button, panel };
}
