import type {
  SavedViewVisibility,
  UserIdentity,
} from "@dsiem/workbench-core/contracts";
import { icon } from "../frame/icons.js";
import { segmentedControlClasses } from "../segmented-control.js";
import type { H as HtmlBuilder } from "../primitives.js";

const audiences = {
  private: { label: "Private", icon: "lock", scope: "Only you" },
  shared: { label: "Shared", icon: "users", scope: "All app users" },
} as const;

type Attribution = {
  readonly visibility: SavedViewVisibility;
  readonly author: UserIdentity | null;
  readonly is_owner: boolean;
};

function creator(row: Attribution) {
  const name = row.author?.name.trim() || row.author?.email;
  if (!name) return row.is_owner ? "you" : null;
  return row.is_owner ? name + " (you)" : name;
}

export function attribution(row: Attribution) {
  const name = creator(row);
  const email = row.author?.email;
  const contact = email && email !== row.author?.name ? " (" + email + ")" : "";
  return (
    audiences[row.visibility].label +
    (name ? " · Created by " + name + contact : "")
  );
}

function badge<M>(h: HtmlBuilder<M>, visibility: SavedViewVisibility) {
  const audience = audiences[visibility];
  return h.span
    .class("wb-audience wb-audience-" + visibility)
    .children(icon(h, audience.icon), audience.label);
}

export function byline<M>(h: HtmlBuilder<M>, row: Attribution) {
  const name = creator(row);
  return h.span
    .class("wb-view-byline")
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
    readonly visibility: SavedViewVisibility;
    readonly canChangeVisibility: boolean;
    readonly onVisibility: (visibility: SavedViewVisibility) => M;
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
  const hintId = options.id + "-permissions";
  return [
    h.div.class("wb-field").children(
      h.label
        .attr("for", titleId)
        .class("wb-field-label")
        .children(options.titleLabel ?? "Title"),
      h.input
        .id(titleId)
        .attr("autofocus", options.autoFocusTitle ? "" : undefined)
        .attr("type", "text")
        .class("wb-input")
        .attr("required", "")
        .attr("maxlength", "160")
        .value(options.title)
        .attr("readonly", options.readOnly ? "" : undefined)
        .attr("placeholder", options.titlePlaceholder)
        .on("input", ({ value }) => options.onChange("title", value)),
    ),
    h.div.children(
      h.label
        .attr("for", bodyId)
        .class("wb-field-label")
        .children(options.bodyLabel ?? "Finding"),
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
      h.legend.class("wb-field-label").children("Who can access this view?"),
      options.canChangeVisibility
        ? h.div.class(segmentedControlClasses.group).children(
            (["private", "shared"] as const).map((value) => {
              const audience = audiences[value];
              return h.label.children(
                h.input
                  .attrs({
                    type: "radio",
                    name: options.id + "-visibility",
                    "aria-label": audience.label,
                    "aria-describedby":
                      options.id +
                      "-" +
                      value +
                      (value === "shared" ? " " + hintId : ""),
                  })
                  .value(value)
                  .checked(options.visibility === value)
                  .disabled(options.readOnly)
                  .on("change", options.onVisibility(value)),
                h.span.class(segmentedControlClasses.option).children(
                  icon(h, audience.icon),
                  h.span.children(audience.label),
                  h.span
                    .id(options.id + "-" + value)
                    .class("wb-audience-scope")
                    .children(audience.scope),
                  options.visibility === value && icon(h, "check"),
                ),
              );
            }),
          )
        : badge(h, options.visibility),
      h.p
        .id(hintId)
        .class("wb-muted")
        .children("All app users can edit, pin, or delete shared views."),
    ),
  ];
}
