import type { Html } from "effect/ui/html";
import { Field, Form } from "effect/ui/kit";
import { AppRoute } from "../navigation.js";
import { decision, type Ticket } from "./api.js";
import { busy, Draft, Message as M, type SaveState } from "./model.js";

export function notice(
  h: Html.H<typeof M.Type>,
  state: typeof SaveState.Type,
  waiting: boolean,
) {
  switch (state._tag) {
    case "Ready":
      return null;
    case "Saving":
      return h.p.attr("role", "status").children("Saving…");
    case "Saved":
      return h.p
        .attr("role", "status")
        .children("Saved · ", state.ticket.subject);
    case "Unconfirmed":
      return h.div.attr("role", "alert").children(
        "Could not confirm the change. ",
        h.button
          .class("wb-btn")
          .disabled(waiting)
          .on("click", M.Retry())
          .children(
            state.change._tag === "Submit"
              ? "Retry submission"
              : "Retry decision",
          ),
      );
    case "Denied":
      return h.p
        .attr("role", "alert")
        .children(
          "You cannot make this change. Check the reviewer and refresh.",
        );
    case "Conflict":
      return h.p
        .attr("role", "alert")
        .children("Another review was saved first. Check the latest status.");
  }
}

function linkedRows(h: Html.H<typeof M.Type>, group: string | null) {
  return group === null
    ? null
    : h.a
        .attr("href", AppRoute.Rows.href({ search: { group } }))
        .children("View rows · ", group);
}

const needsDecision = (ticket: Ticket) =>
  ticket.status === "Open" && (ticket.audit?.assignedToMe ?? true);

const timestamp = (value: string) =>
  new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

export function reviewList(
  h: Html.H<typeof M.Type>,
  tickets: readonly Ticket[],
  state: typeof SaveState.Type,
) {
  if (!tickets.length) return h.p.children("No requests yet.");
  const { actionable = [], rest = [] } = Object.groupBy(tickets, (ticket) =>
    needsDecision(ticket) ? "actionable" : "rest",
  );

  function review(ticket: Ticket) {
    const { id, audit, subject, reviewer, status } = ticket;
    const title = "request-" + id;
    return h.article.attr("aria-labelledby", title).children(
      h.div
        .class("review-details")
        .children(
          h.h4.attr("id", title).children(subject),
          h.span
            .class("review-status")
            .attr("data-status", status)
            .children(reviewer, " · ", status),
          audit
            ? h.p
                .class("wb-muted")
                .children(
                  "Requested by ",
                  audit.requester,
                  " · ",
                  timestamp(audit.submittedAt),
                  audit.decidedAt
                    ? " · Decided " + timestamp(audit.decidedAt)
                    : "",
                )
            : null,
          linkedRows(h, ticket.groupKey),
        ),
      needsDecision(ticket)
        ? h.div.children(
            decision.literals.map((choice) =>
              h.button
                .class(
                  choice === "Approved" ? "wb-btn wb-btn-primary" : "wb-btn",
                )
                .attr("aria-describedby", title)
                .disabled(busy(state))
                .on("click", M.Decide({ id, status: choice }))
                .children(choice === "Approved" ? "Approve" : "Return"),
            ),
          )
        : null,
    );
  }

  return h.div.children(
    actionable.length
      ? h.section.children(
          h.h3.children(
            "Awaiting your review (",
            String(actionable.length),
            ")",
          ),
          actionable.map(review),
        )
      : null,
    rest.length
      ? h.section.children(
          h.h3.children("Requests and decisions"),
          rest.map(review),
        )
      : null,
  );
}

export function requestForm(
  h: Html.H<typeof M.Type>,
  {
    draft,
    state,
    groupKey,
    reviewers,
    waiting,
  }: {
    draft: typeof Draft.State.Type;
    state: typeof SaveState.Type;
    groupKey: string | null;
    reviewers: readonly string[] | null;
    waiting: boolean;
  },
) {
  const { fields } = Draft.validate(draft);
  const noReviewers = reviewers?.length === 0;
  const missingReviewer =
    reviewers !== null &&
    fields.reviewer.value !== "" &&
    !reviewers.includes(fields.reviewer.value);
  const input = (name: keyof typeof fields, label: string) => {
    const field = fields[name];
    const error = field._tag === "Invalid" ? field.errors[0] : undefined;
    return Field(h, {
      key: name,
      props: { invalid: !!error },
      view: (f) =>
        f.root(h.div.class("wb-field")).children(
          f.label(h.label.class("wb-field-label")).children(label),
          name === "reviewer" && reviewers
            ? f
                .control(h.select.class("wb-input"))
                .disabled(noReviewers)
                .value(missingReviewer ? "" : field.value)
                .on("change", ({ value }) => M.Edit({ name, value }))
                .children(
                  h.option
                    .attr("value", "")
                    .children(
                      reviewers.length
                        ? "Choose a reviewer"
                        : "No reviewers available",
                    ),
                  reviewers.map((label) =>
                    h.option.attr("value", label).children(label),
                  ),
                )
            : f
                .control(h.input.class("wb-input"))
                .value(field.value)
                .on("input", ({ value }) => M.Edit({ name, value })),
          f.error(h.p.class("wb-field-error"))?.children(error),
        ),
    });
  };
  return Form(h, {
    onEmit: () => M.Submit({ id: crypto.randomUUID() }),
    view: (form) =>
      form.root(h.form).children(
        h.fieldset.disabled(busy(state)).children(
          linkedRows(h, groupKey),
          input("subject", "Request"),
          input("reviewer", "Reviewer"),
          noReviewers || missingReviewer
            ? h.p
                .attr("role", "status")
                .children(
                  noReviewers
                    ? "Ask your administrator to add a reviewer, then refresh this list. Your draft will stay here."
                    : "This reviewer is no longer available. Choose another reviewer.",
                )
            : null,
          noReviewers || state._tag === "Denied"
            ? h.button
                .class("wb-btn")
                .attr("type", "button")
                .disabled(waiting)
                .on("click", M.Refresh())
                .children("Refresh reviewers")
            : null,
          h.button
            .class("wb-btn wb-btn-primary")
            .attr("type", "submit")
            .disabled(noReviewers || missingReviewer)
            .children("Send for review"),
        ),
      ),
  });
}
