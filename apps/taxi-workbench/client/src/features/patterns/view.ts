import { Struct } from "effect";
import { makeRadioGroup } from "effect/ui/kit";
import type { Filters } from "@effective-analytics/taxi-contracts/filters";
import { icon } from "@effective-analytics/ui-controls";
import { segmentedControlClasses } from "@effective-analytics/workbench-ui";
import { AppRoute } from "../../app/route";
import { formatCompactNumber, formatInteger, money } from "../../lib/format";
import { button, card, panelHeader, type H as Html } from "../../ui/primitives";
import {
  bands,
  type breakdown,
  Message,
  ChartMetric,
  rangeLabel,
  refinement,
  type Settings,
  type Totals,
} from "./model";

type H = Html<Message>;
type Data = ReturnType<typeof breakdown>;
const Metric = makeRadioGroup({ value: ChartMetric });
const change = (settings: Settings) => Message.Changed({ settings });
const describe = (group: Totals) =>
  `${formatInteger(group.trips)} ${group.trips === 1 ? "trip" : "trips"} · ${money(group.revenue, 2)}`;
const shortValue = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumSignificantDigits: 2,
});
const compactMoney = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumSignificantDigits: 3,
});

function summary(
  h: H,
  { selected, all }: Data,
  settings: Settings,
  filters: Filters,
) {
  const rules = refinement(settings);
  const active = rules.filters.length > 0;
  const { trips, revenue, miles, minutes } = selected;
  const share =
    trips > 0 && trips / all.trips < 0.0005
      ? "<0.1%"
      : new Intl.NumberFormat("en-US", {
          style: "percent",
          maximumFractionDigits: 1,
        }).format(trips / all.trips);
  const stat = (label: string, value: string) =>
    h.div.children(h.dt.children(label), h.dd.children(value));
  return card(
    h,
    [
      h.dl
        .class("pattern-stats")
        .attr("aria-live", "polite")
        .children(
          stat(
            active ? `Selected trips · ${share}` : "All matching trips",
            formatInteger(trips),
          ),
          stat("Fare revenue", money(revenue, 2)),
          stat("Avg. fare", trips ? money(revenue / trips, 2) : "—"),
          stat(
            "Avg. distance",
            trips ? `${(miles / trips).toFixed(2)} mi` : "—",
          ),
          stat(
            "Avg. duration",
            trips ? `${(minutes / trips).toFixed(1)} min` : "—",
          ),
        ),
      h.div.class("pattern-links").children(
        active &&
          button(h, {
            label: "Clear selection",
            variant: "ghost",
            onClick: change(Struct.pick(settings, ["metric"])),
          }),
        trips
          ? h.a
              .class("wb-btn wb-btn-primary")
              .attr(
                "href",
                AppRoute.print(
                  AppRoute.Trips({
                    search: {
                      ...filters,
                      ...(active ? { refine: JSON.stringify(rules) } : {}),
                    },
                  }),
                ),
              )
              .children("View trips", icon(h, "arrow-up-right"))
          : h.span.children("No matching trips"),
      ),
    ],
    "pattern-summary",
  );
}

function heatmap(h: H, { matrix }: Data, settings: Settings) {
  const { metric = "trips", distanceBand, fareBand } = settings;
  const peak = Math.max(...matrix.flat().map((cell) => cell[metric]));
  const format = (value: number) =>
    metric === "trips"
      ? formatCompactNumber(value)
      : compactMoney.format(value);
  const clearMatrix = Struct.omit(settings, ["distanceBand", "fareBand"]);
  const axis = (
    field: "distance" | "fare",
    index: number,
    hasTrips: boolean,
  ) => {
    const key = `${field}Band` as const;
    const pressed = settings[key] === index;
    const range = rangeLabel(field, index);
    return h.button
      .class("pattern-axis")
      .attr("type", "button")
      .attr(
        "aria-label",
        field === "distance"
          ? `Distance ${range} miles`
          : `Fare ${range} dollars`,
      )
      .attr("aria-pressed", pressed ? "true" : "false")
      .disabled(!hasTrips && !pressed)
      .on(
        "click",
        change(
          pressed
            ? Struct.omit(settings, [key])
            : { ...clearMatrix, [key]: index },
        ),
      )
      .children(range);
  };
  return card(
    h,
    [
      panelHeader(h, {
        title: "Fare by distance",
        description: "Select a cell or a range to filter trip duration.",
        actions: [
          Metric(h, {
            props: {
              value: metric,
              items: [{ value: "trips" }, { value: "revenue" }],
            },
            onEmit: {
              Picked: ({ value }) => change({ ...settings, metric: value }),
            },
            view: (group) =>
              group
                .root(
                  h.div
                    .class(segmentedControlClasses.group)
                    .attr("aria-label", "Chart metric"),
                )
                .children(
                  group
                    .radio({
                      element: h.button.class(segmentedControlClasses.option),
                      value: "trips",
                    })
                    .children("Trips"),
                  group
                    .radio({
                      element: h.button.class(segmentedControlClasses.option),
                      value: "revenue",
                    })
                    .children("Revenue"),
                ),
          }),
        ],
      }),
      h.div.class("pattern-plot").children(
        h.div
          .class("pattern-scale")
          .children(
            h.span.children("Fare ($)"),
            h.div.children("0", h.span.class("pattern-gradient"), format(peak)),
          ),
        h.div.class("pattern-matrix").children(
          ...bands("fare")
            .reverse()
            .flatMap((fare) => {
              const row = matrix[fare]!;
              return [
                axis(
                  "fare",
                  fare,
                  row.some((cell) => cell.trips > 0),
                ),
                ...row.map((cell, distance) => {
                  if (!cell.trips) return h.span.class("pattern-empty");
                  const label = `${rangeLabel("fare", fare)} dollars · ${rangeLabel("distance", distance)} miles · ${describe(cell)}`;
                  const pressed =
                    fare === fareBand && distance === distanceBand;
                  const selected =
                    (distanceBand === undefined || distanceBand === distance) &&
                    (fareBand === undefined || fareBand === fare);
                  const intensity = peak ? cell[metric] / peak : 0;
                  return h.button
                    .class("pattern-cell")
                    .attr("type", "button")
                    .attr("title", label)
                    .attr("aria-label", label)
                    .attr("aria-pressed", pressed ? "true" : "false")
                    .attr(
                      "data-selected",
                      selected &&
                        (fareBand !== undefined || distanceBand !== undefined)
                        ? "true"
                        : "false",
                    )
                    .style({
                      backgroundColor: `color-mix(in srgb, var(--pattern-ink) ${intensity * 100}%, var(--pattern-pale))`,
                      color: `light-dark(${intensity > 0.75 ? "white" : "black"}, ${intensity > 0.48 ? "black" : "white"})`,
                    })
                    .on(
                      "click",
                      change(
                        pressed
                          ? clearMatrix
                          : {
                              ...settings,
                              fareBand: fare,
                              distanceBand: distance,
                            },
                      ),
                    )
                    .children(
                      h.span
                        .class("pattern-value")
                        .children(format(cell[metric])),
                      h.span
                        .class("pattern-short")
                        .children(
                          cell[metric] < 1000
                            ? formatCompactNumber(cell[metric])
                            : shortValue.format(cell[metric]),
                        ),
                    );
                }),
              ];
            }),
          h.span,
          ...bands("distance").map((index) =>
            axis(
              "distance",
              index,
              matrix.some((row) => row[index]!.trips > 0),
            ),
          ),
        ),
        h.p.class("pattern-x").children("Distance (mi)"),
      ),
      h.p
        .class("wb-panel-footer")
        .children(
          "Ranges include the lower bound and exclude the upper bound. Blank cells have no trips.",
        ),
    ],
    "pattern-heatmap",
  );
}

function durationChart(h: H, { durations }: Data, settings: Settings) {
  const { metric = "trips", durationBand } = settings;
  const peak = Math.max(...durations.map((group) => group[metric]));
  return card(
    h,
    [
      panelHeader(h, {
        title: "Trip duration",
        description: "Select a time range to filter the heatmap.",
      }),
      h.div.class("pattern-bars").children(
        h.div
          .class("pattern-scale")
          .children(
            "Minutes",
            h.span.children(metric === "trips" ? "Trips" : "Fare revenue"),
          ),
        ...durations.map((group, index) => {
          const pressed = durationBand === index;
          const range = rangeLabel("duration", index);
          const label = `${range} minutes · ${describe(group)}`;
          return h.button
            .class("pattern-bar")
            .attr("type", "button")
            .attr("aria-label", label)
            .attr("title", label)
            .attr("aria-pressed", pressed ? "true" : "false")
            .disabled(!group.trips && !pressed)
            .on(
              "click",
              change(
                pressed
                  ? Struct.omit(settings, ["durationBand"])
                  : { ...settings, durationBand: index },
              ),
            )
            .children(
              h.span.children(range),
              h.span.class("pattern-track").children(
                h.span.style({
                  width: `${peak ? (group[metric] / peak) * 100 : 0}%`,
                }),
              ),
              h.strong.children(
                metric === "trips"
                  ? formatInteger(group.trips)
                  : money(group.revenue, 2),
              ),
            );
        }),
      ),
      h.div
        .class("wb-panel-footer")
        .children(
          h.span.children(
            durationBand === undefined
              ? "All durations"
              : `${rangeLabel("duration", durationBand)} minutes selected`,
          ),
          h.span.children(
            metric === "trips" ? "By trip count" : "USD · fares only",
          ),
        ),
    ],
    "pattern-duration",
  );
}

export function patternsView(
  h: H,
  data: Data,
  settings: Settings,
  filters: Filters,
) {
  return h.div
    .class("patterns")
    .attr("data-metric", settings.metric ?? "trips")
    .children(
      summary(h, data, settings, filters),
      h.div
        .class("pattern-charts")
        .children(heatmap(h, data, settings), durationChart(h, data, settings)),
    );
}
