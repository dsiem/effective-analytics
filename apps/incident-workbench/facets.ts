import { searchSelect } from "./search-picker";
import type { H } from "@dsiem/workbench-ui";
import { icon } from "@dsiem/ui-controls";
import type { Msg } from "./model";
import type { Study } from "./study";
import { options } from "./ui";
import { facetCounts, logFilters } from "./log-filters";

export const clearLogs = {
  include: "",
  exclude: "",
  level: "",
  logSearch: "",
  facetSearch: "",
  background: "",
};
const compact = new Intl.NumberFormat("en", {
  notation: "compact",
  maximumFractionDigits: 1,
});
export function facets(
  h: H<Msg>,
  s: Study,
  update: (patch: Record<string, string>) => Msg,
) {
  const f = s.filters,
    filters = logFilters(f);
  const rows = s.logs.filter(
    (l) =>
      (l.at >= s.contextFrom && l.at < s.to) ||
      (l.at >= s.baselineFrom && l.at < s.baselineTo),
  );
  const keys = [
    "Device",
    "Version",
    "Pattern",
    ...[...new Set(rows.flatMap((l) => Object.keys(l.fields)))].sort(),
  ];
  const key = f.facet && keys.includes(f.facet) ? f.facet : "Device";
  const levels = facetCounts(rows, filters, "Level");
  const values = [...facetCounts(rows, filters, key)]
    .filter(([v]) =>
      v.toLowerCase().includes((f.facetSearch ?? "").toLowerCase()),
    )
    .sort((a, b) => b[1] - a[1]);
  const chip = (label: string, patch: Record<string, string>) =>
    h.button
      .class("wb-btn", "pl-chip")
      .attr("aria-label", "Remove " + label)
      .on("click", update(patch))
      .children(label, icon(h, "x"));
  return h.div.class("pl-facets").children(
    h.div.class("pl-levels").children(
      [...levels]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([level, n]) =>
          h.button
            .class("wb-btn")
            .attrs({
              "aria-pressed": filters.include.has("Level", level)
                ? "true"
                : "false",
              "aria-label": "Filter " + level,
              title:
                n.toLocaleString() +
                " events across focus, context and baseline",
            })
            .on("click", update(filters.toggle("Level", level)))
            .children(
              h.span
                .class("pl-level")
                .attr("data-level", level)
                .children(level),
              compact.format(n),
            ),
        ),
      filters.active &&
        h.button
          .class("wb-btn", "wb-btn-ghost", "pl-clear")
          .on("click", update(clearLogs))
          .children("Clear log filters"),
    ),
    filters.active &&
      h.div.class("pl-levels").children(
        f.logSearch && chip(f.logSearch, { logSearch: "" }),
        [filters.include, filters.exclude].flatMap((set, i) =>
          Array.from(set, ([k, v]) =>
            chip(k + (i ? " ≠ " : " = ") + v, filters.toggle(k, v, !!i)),
          ),
        ),
      ),
    h.details.class("pl-picker").children(
      h.summary.children("Filter by field"),
      h.div.class("pl-levels").children(
        searchSelect(
          h,
          "Filter field",
          key,
          options(keys),
          (facet) => update({ facet, facetSearch: "" }),
          { search: "fields" },
        ),
        h.input
          .class("wb-input", "ip-search")
          .attrs({
            type: "search",
            "aria-label": "Find field values",
            placeholder: "Find " + key.toLowerCase() + " values…",
          })
          .value(f.facetSearch ?? "")
          .on("input", (e) => update({ facetSearch: e.value })),
      ),
      h.small.children(
        "Event counts span focus, context and baseline, ignoring this field’s selections. Values within a field match any selection. Different fields must all match. You can also search with level:info, device:, version: or pattern:.",
      ),
      h.div.class("pl-values").children(
        values.length
          ? values.map(([value, n]) =>
              h.div.class("pl-value").children(
                h.span.children(value || "(empty)"),
                h.small.children(n.toLocaleString()),
                [false, true].map((omit) => {
                  const label = omit ? "Exclude" : "Include";
                  return h.button
                    .class("wb-btn")
                    .attrs({
                      "aria-pressed": (omit
                        ? filters.exclude
                        : filters.include
                      ).has(key, value)
                        ? "true"
                        : "false",
                      "aria-label": label + " " + key + " " + value,
                    })
                    .on("click", update(filters.toggle(key, value, omit)))
                    .children(label);
                }),
              ),
            )
          : "No matching values.",
      ),
    ),
  );
}
