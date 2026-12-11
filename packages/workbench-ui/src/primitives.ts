import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import {
  comparisonValue,
  metricChange,
  type MetricComparison,
} from "./metric-change.js";

export type H<Message> = Html.H<Message>;
export type Child<M = never> = View.Content<M> | string;

export const card = <Message, C extends View.Children<Message>>(
  h: H<Message>,
  children: C,
  classes = "",
) => h.div.class(`wb-card ${classes}`).children(children);

/** Presentation only: callers own the metric's meaning and formatting. */
export const metric = <Message>(
  h: H<Message>,
  options: {
    readonly label: string;
    readonly value: string | MetricComparison;
    readonly detail: string;
    readonly icon?: Child<Message>;
  },
) =>
  card(
    h,
    [
      h.div
        .class("wb-metric-heading")
        .children(
          h.h2.class("wb-metric-label").children(options.label),
          ...(options.icon
            ? [h.span.class("wb-metric-icon").children(options.icon)]
            : []),
        ),
      h.p
        .class("wb-metric-value")
        .children(
          typeof options.value === "string"
            ? options.value
            : comparisonValue(options.value, options.value.current),
        ),
      ...(typeof options.value === "string"
        ? []
        : [
            h.p
              .class("wb-metric-comparison")
              .children(
                metricChange(h, options.value),
                h.span.children(
                  ` ${options.value.referenceLabel}: ${comparisonValue(options.value, options.value.reference)}`,
                ),
              ),
          ]),
      h.p.class("wb-metric-detail").children(options.detail),
    ],
    "wb-metric",
  );

export const panelHeader = <Message>(
  h: H<Message>,
  options: {
    readonly title: string;
    readonly description?: string;
    readonly actions?: Child<Message>[];
  },
) =>
  h.div
    .class("wb-panel-header")
    .children(
      h.div.children(
        h.h2.children(options.title),
        ...(options.description
          ? [h.p.class("wb-panel-description").children(options.description)]
          : []),
      ),
      ...(options.actions?.length
        ? [h.div.class("wb-panel-actions").children(options.actions)]
        : []),
    );
export const title = <Message>(
  h: H<Message>,
  text: string,
  description: string,
  actions: Child<Message>[] = [],
) =>
  h.div
    .class("wb-page-title")
    .children(
      h.div.children(
        h.h1.children(text),
        h.p.class("wb-page-description").children(description),
      ),
      ...(actions.length
        ? [h.div.class("wb-page-title-actions").children(actions)]
        : []),
    );
