import type {
  SavedFilterVisibility,
  UserIdentity,
} from "@effective-analytics/workbench-core/contracts";
import { icon } from "@effective-analytics/ui-controls";
import { segmentedControlClasses } from "../segmented-control.js";
import type { H as HtmlBuilder } from "../primitives.js";
import { maxTitleLength } from "./editor.js";

const audiences = {
  private: { label: "Private", icon: "lock", scope: "Only you" },
  shared: { label: "Shared", icon: "users", scope: "All app users" },
} as const;

type Attribution = {
  readonly visibility: SavedFilterVisibility;
  readonly author: UserIdentity | null;
  readonly is_owner: boolean;
};

function creator({ author, is_owner }: Attribution, includeEmail = false) {
  const name = author?.name.trim() || author?.email;
  if (!name) return is_owner ? "you" : null;
  const email = author?.email;
  const contact = includeEmail && email && email !== name ? ` (${email})` : "";
  return name + (is_owner ? " (you)" : "") + contact;
}

export function attribution(row: Attribution) {
  const name = creator(row, true);
  return (
    audiences[row.visibility].label + (name ? " · Created by " + name : "")
  );
}

function badge<M>(h: HtmlBuilder<M>, visibility: SavedFilterVisibility) {
  const audience = audiences[visibility];
  return h.span
    .class("wb-audience wb-audience-" + visibility)
    .children(icon(h, audience.icon), audience.label);
}

export function byline<M>(h: HtmlBuilder<M>, row: Attribution) {
  const name = creator(row);
  return h.span
    .class("wb-filter-byline")
    .children(
      badge(h, row.visibility),
      name &&
        h.span
          .attr("title", row.author?.email ?? undefined)
          .children("by " + name),
    );
}

export function fields<M>(
  h: HtmlBuilder<M>,
  options: {
    readonly id: string;
    readonly title: string;
    readonly body: string;
    readonly readOnly: boolean;
    readonly visibility: SavedFilterVisibility;
    readonly onVisibility: (visibility: SavedFilterVisibility) => M;
    readonly onChange: (field: "title" | "body", value: string) => M;
    readonly autoFocusTitle?: boolean;
    readonly titleLabel?: string;
    readonly bodyLabel?: string;
    readonly titlePlaceholder?: string;
    readonly bodyPlaceholder?: string;
  },
) {
  const titleId = `${options.id}-title`;
  const bodyId = `${options.id}-body`;
  return [
    h.div.class("wb-field").children(
      h.label
        .attr("for", titleId)
        .class("wb-field-label")
        .children(options.titleLabel ?? "Filter name"),
      h.input
        .id(titleId)
        .attr("autofocus", options.autoFocusTitle ? "" : undefined)
        .attr("type", "text")
        .class("wb-input")
        .attr("required", "")
        .attr("maxlength", String(maxTitleLength))
        .value(options.title)
        .attr("readonly", options.readOnly ? "" : undefined)
        .attr("placeholder", options.titlePlaceholder)
        .on("input", ({ value }) => options.onChange("title", value)),
    ),
    h.div.children(
      h.label
        .attr("for", bodyId)
        .class("wb-field-label")
        .children(options.bodyLabel ?? "Finding (optional)"),
      h.textarea
        .id(bodyId)
        .class("wb-input wb-finding-body")
        .attr("maxlength", "10000")
        .value(options.body)
        .attr("readonly", options.readOnly ? "" : undefined)
        .attr("placeholder", options.bodyPlaceholder)
        .on("input", ({ value }) => options.onChange("body", value)),
    ),
    h.fieldset.class("wb-visibility").children(
      h.legend.class("wb-field-label").children("Who can use these filters?"),
      h.div.class(segmentedControlClasses.group).children(
        (["private", "shared"] as const).map((value) => {
          const audience = audiences[value];
          const hint =
            value === "shared"
              ? "Everyone can apply these filters and save a copy. Only you can edit, pin, or delete the original."
              : undefined;
          return h.label.attr("title", hint).children(
            h.input
              .attrs({
                type: "radio",
                name: options.id + "-visibility",
                "aria-label": audience.label,
                "aria-description": hint ?? audience.scope,
              })
              .value(value)
              .checked(options.visibility === value)
              .disabled(options.readOnly)
              .on("change", options.onVisibility(value)),
            h.span
              .class(segmentedControlClasses.option)
              .children(
                icon(h, audience.icon),
                h.span.children(audience.label),
                h.span.class("wb-audience-scope").children(audience.scope),
                options.visibility === value && icon(h, "check"),
              ),
          );
        }),
      ),
    ),
  ];
}
