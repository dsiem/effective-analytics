import type { H } from "@dsiem/workbench-ui";
import { icon } from "@dsiem/ui-controls";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import { M, type Model, type Msg, type Filters } from "./model";

export function viewBar(
  h: H<Msg>,
  m: Model,
  page: "inbox" | "telemetry",
  filters: Filters,
) {
  const views = (m.snapshot.workspace.views ?? []).filter(
    (v) => v.page === page,
  );
  const link = (v: (typeof views)[number]) =>
    "#" + page + "?" + new URLSearchParams(v.filters);
  return h.div.class("iw-views").children(
    h.details.children(
      h.summary
        .class("wb-btn", "wb-btn-outline")
        .children(icon(h, "layers"), "Saved views", icon(h, "chevron-down")),
      h.div.class("iw-view-panel").children(
        h.strong.children(
          "Save this " + (page === "inbox" ? "queue" : "investigation"),
        ),
        h.small.children(
          "Anyone using this workspace can reopen these filters against the latest data.",
        ),
        h.div.class("iw-line").children(
          h.input
            .class("wb-input")
            .attrs({
              "aria-label": "View name",
              placeholder: "Name this view",
              maxlength: "64",
            })
            .value(m.viewName)
            .on("input", (e) => M.ViewName({ name: e.value })),
          button(h, {
            label: "Save view",
            variant: "primary",
            disabled: m.saving || !m.viewName.trim(),
            onClick: M.Save({
              change: {
                kind: "saveView",
                view: { page, name: m.viewName, filters },
              },
            }),
          }),
        ),
        views.map((v) =>
          h.div.class("iw-view-row").children(
            h.a.attr("href", link(v)).children(v.name),
            h.details.children(
              h.summary.children("Remove"),
              button(h, {
                label: "Remove from workspace",
                disabled: m.saving,
                onClick: M.Save({ change: { kind: "removeView", id: v.id } }),
              }),
            ),
          ),
        ),
      ),
    ),
    views
      .slice(0, 4)
      .map((v) =>
        h.a
          .class("wb-btn", "wb-btn-outline")
          .attr("href", link(v))
          .children(v.name),
      ),
  );
}

export function filterToggle(h: H<Msg>, open: boolean) {
  return button(h, {
    label: h.span
      .class("iw-line")
      .children(icon(h, "filter"), "Filters", icon(h, "chevron-down")),
    onClick: M.ToggleScope(),
  }).attr("aria-expanded", open ? "true" : "false");
}
