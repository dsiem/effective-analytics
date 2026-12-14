import { Effect, Layer, Schema, Stream, Struct } from "effect";
import { readView } from "./read-view.js";
import { Command, Head, Router, Subscription, UiSchema } from "effect/ui";
import { BrowserHost, BrowserRouter, Html } from "effect/ui/html";
import type { LocalTableOptions } from "@effective-analytics/table";
import {
  chartSkeleton,
  tableSkeleton,
  seriesChart,
} from "@effective-analytics/workbench-ui";
import { bars, chart } from "./chart.js";
import {
  ApiClient,
  queries,
  queryLayers,
  refresh,
  type ReportData,
} from "./client.js";
import {
  CancelRead,
  querySnackbar,
  Notice,
  notices,
  progressLayer,
} from "@effective-analytics/workbench-ui/query-progress";
import {
  AppRoute,
  Message,
  pages,
  pageName,
  payloadFor,
  sharedSearch,
} from "./navigation.js";
import { limit, preview, title } from "./report.js";
import "@effective-analytics/workbench-ui/styles.css";
import "./style.css";

// @workflow
import { Workflow } from "./workflow/page.js";
// @end
const columns: LocalTableOptions["columns"] = Object.entries(
  preview.fields,
).map(([name, field]) => ({
  name,
  kind: ["date", "timestamp"].includes(field.sqlType)
    ? "date"
    : ["int4", "int8", "numeric", "double"].includes(field.sqlType)
      ? "number"
      : "text",
}));
const cells = (
  row: Readonly<Record<string, string | number | boolean | bigint | null>>,
) => columns.map(({ name }) => (row[name] === null ? null : String(row[name])));

function groupChart(
  h: Html.H<Message>,
  groups: ReturnType<typeof bars>,
  search: AppRoute["search"],
) {
  return h.section.class("wb-card overview").children(
    h.div.children(
      h.h2.children(chart.title),
      h.p.children(
        groups.length > 5
          ? "Top five values in this preview"
          : "Select a value to see its rows",
      ),
    ),
    seriesChart(h, groups.slice(0, 5), {
      kind: "bar",
      title: chart.title,
      label: (bar) => bar.label,
      value: (bar) => bar.value,
      action: (bar) => ({
        key: bar.key,
        pressed: bar.key === search.group,
        message: Message.Select({ group: bar.key }),
      }),
    }),
  );
}

const Props = Schema.Struct({ route: AppRoute });
const Model = Schema.Struct({ ...Props.fields });
const { localTable } = await import("@effective-analytics/table");
function groupTable(
  h: Html.H<Message>,
  groups: ReturnType<typeof bars>,
  search: AppRoute["search"],
) {
  return h.section.class("wb-card grid").children(
    localTable(h, {
      caption: chart.title,
      columns: [
        { name: "Group", kind: "text" },
        { name: chart.title, kind: "number" },
      ],
      rows: groups,
      cells: (bar) => [bar.label, String(bar.value)],
      link: (bar) => ({
        label: "View " + bar.label,
        href: AppRoute.Rows.href({ search: { ...search, group: bar.key } }),
      }),
    }),
  );
}

const Progress = UiSchema.TaggedEnum({
  Changed: { reads: Schema.Array(Notice) },
  Checked: { warming: Schema.Boolean },
  Cancel: { id: Schema.String },
});
const Pending = Html.component({
  name: "Pending",
  props: Schema.Struct({ warehouse: Schema.Boolean }),
  restore: false,
  model: Schema.Struct({
    reads: Schema.Array(Notice),
    warming: Schema.Boolean,
  }),
  message: Progress,
}).make({
  init: () => ({ reads: [], warming: false }),
  update: {
    Changed: ($, { reads }) =>
      $.evolve({ reads, warming: reads.length > 0 && $.model.warming }),
    Checked: ($, { warming }) => $.evolve({ warming }),
    Cancel: ($, { id }) => $.run(CancelRead.make({ id }).pipe(Command.asNoop)),
  },
  subscriptions: ({ model, props }) => [
    Subscription.make(
      "ActiveReads",
      notices.pipe(Stream.map((reads) => Progress.Changed({ reads }))),
    ),
    props.warehouse &&
      model.reads.length > 0 &&
      Subscription.make(
        "WarehouseStatus",
        Stream.fromEffectRepeat(
          ApiClient.use(({ reports }) => reports.warehouseStatus()).pipe(
            Effect.timeout("5 seconds"),
            Effect.orElseSucceed(() => "done" as const),
            Effect.delay("1500 millis"),
          ),
        ).pipe(
          Stream.takeUntil((phase) => phase === "done"),
          Stream.map((phase) =>
            Progress.Checked({ warming: phase === "starting" }),
          ),
        ),
      ),
  ],
  view: (h, { warming, reads }) =>
    querySnackbar(h, reads, (id) => Progress.Cancel({ id }), warming),
});

const Dashboard = Html.component({
  name: "Dashboard",
  restore: false,
  props: Props,
  model: Model,
  message: Message,
  queries,
}).make({
  head: ({ model }) => [Head.title(pageName(model.route) + " · " + title)],
  init: ($) => $.props,
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) =>
      Message.ChangedRoute({ route }),
    ),
  ],
  update: ($, message) => {
    const { route } = $.model;
    switch (message._tag) {
      case "ChangedRoute":
        return $.evolve({ route: message.route });
      case "Select":
        return $.run(
          Router.patchSearch(
            AppRoute,
            route,
            {
              group:
                route.search.group === message.group
                  ? undefined
                  : message.group,
            },
            { history: "push" },
          ).pipe(Command.asNoop),
        );
      case "Refresh":
        return $.run(refresh.make());
    }
  },
  view: (h, { route }) => {
    const search = sharedSearch(route);
    const nav = h.nav.attr("aria-label", "Report").children(
      h.div.class("wb-segments").children(
        Struct.keys(pages).map((page) =>
          h.a
            .class("wb-segment")
            .attr("href", AppRoute[page].href({ search }))
            .attr("aria-current", page === route._tag ? "page" : undefined)
            .children(pages[page]),
        ),
      ),
      h.button
        .class("wb-btn")
        .attr("aria-pressed", search.group === undefined ? "true" : "false")
        .on("click", Message.Select({}))
        .children("All rows"),
    );
    if (!payloadFor(route))
      return h.p
        .attr("role", "alert")
        .children(
          "Invalid filters. ",
          h.a.attr("href", AppRoute.Overview.href()).children("Reset filters"),
        );
    // @workflow
    // Keep the child mounted so its draft survives navigation.
    const workflow = Workflow(h, {
      props: {
        screen:
          route._tag === "Request" || route._tag === "Reviews"
            ? route._tag
            : null,
        groupKey: typeof search.group === "string" ? search.group : null,
        queueHref: AppRoute.Reviews.href({ search }),
      },
    });
    if (route._tag === "Request" || route._tag === "Reviews")
      return h.div.children(
        nav,
        workflow,
        Pending(h, { props: { warehouse: false } }),
      );
    // @end
    const loading = () =>
      h.div
        .class("report-loading")
        .attr("aria-busy", "true")
        .children(
          route._tag === "Overview" ? chartSkeleton(h, chart.title) : null,
          h.section
            .class("wb-card grid")
            .children(
              tableSkeleton(
                h,
                route._tag === "Groups"
                  ? ["Group", chart.title]
                  : columns.map((column) => column.name),
              ),
            ),
        );
    const show = (
      value: typeof ReportData.success.Type,
      waiting: boolean,
      cancelled = false,
    ) => {
      const { rows, source } = value;
      const groups = bars(rows);
      const selected = groups.find((bar) => bar.key === search.group);
      const visible = selected?.rows ?? rows;
      const table = () => {
        if (search.group !== undefined && !selected)
          return h.p
            .attr("role", "alert")
            .children(
              "This selection is unavailable in the preview. Choose All rows to reset.",
            );
        if (!rows.length) return h.p.children("No rows matched this report.");
        if (route._tag === "Groups") return groupTable(h, groups, search);
        return h.section.class("wb-card grid").children(
          localTable(h, {
            key: selected?.key ?? "",
            caption: title,
            columns,
            rows: visible,
            cells,
          }),
        );
      };

      return h.div.children(
        h.div
          .class("summary")
          .children(
            h.p
              .attr("role", "status")
              .children(
                source,
                " · ",
                waiting
                  ? "Refreshing…"
                  : cancelled
                    ? "Refresh cancelled. Showing previous results."
                    : `${rows.length} rows · ${columns.length} columns · Preview limited to ${limit} rows`,
              ),
            h.button
              .class("wb-btn")
              .disabled(waiting)
              .on("click", Message.Refresh())
              .children("Refresh ↻"),
          ),
        selected
          ? h.p.class("selection").children("Selected · ", selected.label)
          : null,
        route._tag === "Overview" && groups.length
          ? groupChart(h, groups, search)
          : null,
        table(),
      );
    };
    const detail = readView(h, h.queries.report, {
      label: "Report",
      retry: Message.Refresh(),
      loading,
      show,
    });
    return h.div.children(
      nav,
      // @workflow
      workflow,
      // @end
      detail,
      Pending(h, { props: { warehouse: true } }),
    );
  },
});

const scheme = matchMedia("(prefers-color-scheme: dark)");
const syncTheme = () =>
  document.documentElement.classList.toggle("dark", scheme.matches);
syncTheme();
scheme.addEventListener("change", syncTheme);

document.getElementById("title")!.textContent = title;
const container = document.getElementById("report")!;
container.replaceChildren();
BrowserHost.mount(Dashboard, Router.props(AppRoute), container).pipe(
  Layer.provide([
    BrowserRouter.layer({ routes: AppRoute, restore: false }),
    ...queryLayers,
  ]),
  Layer.provideMerge(progressLayer),
  Layer.provide(ApiClient.layer),
  Layer.launch,
  Effect.runFork,
);
