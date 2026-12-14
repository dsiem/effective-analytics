import { card, panelHeader, type H } from "./primitives.js";

export const skeleton = <M>(h: H<M>, width = "100%", height = ".8rem") =>
  h.span
    .class("wb-skeleton")
    .attr("aria-hidden", "true")
    .style({ width, height });

export const metricSkeleton = <M>(h: H<M>, label: string) =>
  card(
    h,
    [
      h.div
        .class("wb-metric-heading")
        .children(
          h.span.class("wb-metric-label").children(label),
          skeleton(h, "1.625rem", "1.625rem"),
        ),
      skeleton(h, "56%", "2.25rem"),
      skeleton(h, "78%"),
    ],
    "wb-metric",
  );

export const chartSkeleton = <M>(h: H<M>, title: string) =>
  card(h, [
    panelHeader(h, { title }),
    h.div.class("wb-skeleton wb-skeleton-plot").attr("aria-hidden", "true"),
  ]);

export function tableSkeleton<M>(
  h: H<M>,
  headers: readonly string[],
  count = 8,
  showHeader = true,
) {
  return h.div
    .class("wb-skeleton-table")
    .attr("aria-hidden", "true")
    .children(
      h.table
        .style({ minWidth: `${headers.length * 7}rem` })
        .children(
          showHeader
            ? h.thead.children(
                h.tr.children(headers.map((label) => h.th.children(label))),
              )
            : null,
          h.tbody.children(
            Array.from({ length: count }, (_, i) =>
              h.tr.children(
                headers.map((_, j) =>
                  h.td.children(
                    skeleton(h, `${48 + ((i * 13 + j * 23) % 45)}%`),
                  ),
                ),
              ),
            ),
          ),
        ),
    );
}
