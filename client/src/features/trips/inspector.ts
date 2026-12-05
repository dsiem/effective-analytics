import { observedRead } from "../../lib/request-state";
import { tripComments, type TripDetailRead } from "./records";
import { commentList } from "@dsiem/workbench-ui/record-explorer";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import type { Html } from "effect/ui/html";
import type { Coordinates } from "@dsiem/taxi-contracts/trips";
import { money } from "../../lib/format";
import { dialog } from "../../ui/dialog";
import { icon } from "../../ui/icons";
import {
  alert,
  badge,
  button,
  type Child,
  error,
  loading,
} from "../../ui/primitives";
import { Message as M } from "./messages";
import type { Model } from "./model";

type H = Html.H<typeof M.Type>;

const close = (h: H, label = "Close") =>
  button(h, {
    label: icon(h, "x"),
    onClick: M.Close(),
    className: " wb-dialog-close",
    variant: "ghost",
  }).attr("aria-label", label);
type Reads = {
  detail: TripDetailRead;
  comments: Parameters<typeof tripComments.rows>[2];
};
export function inspectorView(
  h: H,
  model: Model,
  editor: typeof tripComments.editor.Model.Type,
  reads: Reads,
) {
  const selected = Option.getOrUndefined(model.selectedRow);
  if (!selected) return null;
  const { detail: tripDetails, comments: thread } = reads;
  const { value: loadedTrip, error: loadError } = observedRead(tripDetails);
  const trip = loadedTrip ?? selected;
  const commentSnapshot =
    AsyncResult.isSuccess(tripDetails) && tripDetails.value._tag === "Success"
      ? tripDetails.value.success
      : selected;
  const details = loadedTrip?.details;
  const location = (point: typeof Coordinates.Type | null) =>
    point
      ? `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}`
      : "Unavailable";
  const amount = (value: number | null) =>
    value === null ? "Unavailable" : money(value, 2);
  const payment = [
    "Unknown",
    "Credit card",
    "Cash",
    "No charge",
    "Dispute",
    "Unknown",
    "Voided trip",
  ];
  const draft = editor.commentDrafts[trip.trip_id];
  const threadData = Option.getOrUndefined(AsyncResult.value(thread));
  const denial = tripComments.denial(thread);
  const readError =
    Option.getOrUndefined(AsyncResult.error(thread)) ??
    denial?.error ??
    (threadData?.more._tag === "Failed" ? threadData.more.error : undefined);
  const postError = Option.getOrUndefined(
    Option.filter(
      editor.postError,
      (failure) => failure.rowId === trip.trip_id,
    ),
  )?.error;
  const loadingComments = thread.waiting || threadData?.more._tag === "Loading";
  const rows =
    thread.waiting && threadData
      ? []
      : tripComments.rows(editor, selected, thread);
  const more =
    !denial &&
    (threadData?.more._tag === "Available" ||
      threadData?.more._tag === "Failed");
  const info = (label: string, value: string) =>
    h.div.children(h.dt.children(label), h.dd.children(value));
  const disclosure = (label: string, children: Child<typeof M.Type>[]) =>
    h.details
      .class("trip-detail-group")
      .children(
        h.summary.children(h.span.children(label), icon(h, "chevron-down")),
        ...children,
      );
  const comments: Child<typeof M.Type>[] =
    loadingComments && !rows.length
      ? [loading(h, "Loading comments…")]
      : readError && !rows.length
        ? [error(h, readError, more ? M.MoreComments() : M.RetryComments())]
        : [
            ...(!rows.length
              ? [
                  h.div
                    .class("empty-comments")
                    .children(
                      h.p
                        .class("text-sm font-medium")
                        .children("Know the story behind this ride?"),
                      h.p
                        .class("wb-muted text-xs leading-5 mt-1")
                        .children("Add the first comment."),
                    ),
                ]
              : []),
            commentList(h, rows),
            ...(readError ? [alert(h, readError)] : []),
            ...(more || readError
              ? [
                  button(h, {
                    label: loadingComments
                      ? "Loading…"
                      : readError
                        ? "Retry loading comments"
                        : "Load older comments",
                    onClick: more ? M.MoreComments() : M.RetryComments(),
                    disabled: loadingComments,
                    className: " w-full mt-4",
                  }),
                ]
              : []),
          ];
  return dialog(h, {
    id: "trip-details-dialog",
    onClose: M.Close(),
    className: "wb-dialog-panel wb-sheet trip-inspector",
    children: (title) => [
      close(h),
      h.div.class("wb-dialog-header").children(
        title
          .attr(
            "autofocus",
            model.inspectorFocus === "details" ? "" : undefined,
          )
          .attr("tabindex", "-1")
          .children("Record details"),
      ),
      h.div.class("wb-sheet-body").children(
        h.section
          .attr("aria-label", "Selected trip")
          .class("trip-summary")
          .children(
            h.p
              .class("text-lg font-semibold mb-3")
              .children(`${trip.pickup_zip} → ${trip.dropoff_zip}`),
            h.dl
              .class("trip-summary-grid")
              .children(
                info("Pickup", trip.pickup_at),
                info("Drop-off", trip.dropoff_at),
                info("Fare", money(trip.fare, 2)),
                ...(details
                  ? [
                      info(
                        "Total · excl. cash tips",
                        amount(details.total_amount),
                      ),
                    ]
                  : []),
                info("Distance", `${trip.distance.toFixed(2)} mi`),
                info("Duration", `${trip.duration.toFixed(1)} min`),
                ...(details
                  ? [
                      info(
                        "Passengers · driver reported",
                        details.passenger_count === null
                          ? "Unavailable"
                          : String(details.passenger_count),
                      ),
                      info(
                        "Payment",
                        payment[details.payment_type ?? 0] ?? "Unknown",
                      ),
                    ]
                  : []),
              ),
            ...(AsyncResult.isWaiting(tripDetails)
              ? [
                  h.p
                    .attr("role", "status")
                    .class("wb-muted text-sm")
                    .children("Loading trip details…"),
                ]
              : []),
            ...(loadError
              ? [
                  alert(h, loadError),
                  button(h, {
                    label: "Retry loading trip details",
                    onClick: M.RetryDetail(),
                  }),
                ]
              : []),
            ...(details
              ? [
                  disclosure("Fare breakdown", [
                    h.dl
                      .class("trip-fare-breakdown")
                      .children(
                        info("Base fare", money(trip.fare, 2)),
                        info("Recorded tip", amount(details.tip_amount)),
                        info("Tolls", amount(details.tolls_amount)),
                        info("Extras", amount(details.extra)),
                        info("MTA tax", amount(details.mta_tax)),
                        info(
                          "Improvement surcharge",
                          amount(details.improvement_surcharge),
                        ),
                      ),
                    h.p
                      .class("wb-muted text-xs pb-3")
                      .children("Recorded tip and total exclude cash tips."),
                  ]),
                  disclosure("Source details", [
                    h.dl
                      .class("trip-source-details")
                      .children(
                        info("Trip ID", trip.trip_id),
                        info(
                          "Pickup GPS · latitude, longitude",
                          location(details.pickup_location),
                        ),
                        info(
                          "Drop-off GPS · latitude, longitude",
                          location(details.dropoff_location),
                        ),
                        info(
                          "Rate code · provider",
                          `${details.rate_code_id ?? "Unknown"} · ${details.vendor_id ?? "Unknown"}`,
                        ),
                        info("Source file", details.source_file),
                      ),
                  ]),
                ]
              : []),
          ),
        h.div.class("flex justify-between items-center mb-3").children(
          h.h2
            .id("trip-comments-heading")
            .attr(
              "autofocus",
              model.inspectorFocus === "comments" ? "" : undefined,
            )
            .attr("tabindex", "-1")
            .children("Comments"),
          badge(h, "Shared with your team"),
        ),
        ...comments,
      ),
      h.form
        .class(
          `comment-composer${draft?.body.length || postError ? " is-expanded" : ""}`,
        )
        .on("submit", M.Post({ row: commentSnapshot }), {
          preventDefault: true,
        })
        .children(
          h.label
            .attr("for", "trip-comment")
            .class("sr-only")
            .children("Add a comment"),
          h.textarea
            .id("trip-comment")
            .value(draft?.body ?? "")
            .on("input", ({ value }) =>
              M.Edit({ rowId: trip.trip_id, body: value }),
            )
            .attrs({
              placeholder: "Add a comment…",
              rows: "1",
              maxlength: "4000",
            })
            .class("wb-input"),
          ...(postError
            ? [
                alert(
                  h,
                  postError,
                  typeof postError === "string"
                    ? " Your draft is kept here. Retry when ready."
                    : " Your draft is kept here.",
                ),
              ]
            : []),
          ...(Option.contains(editor.posted, trip.trip_id)
            ? [
                h.p
                  .attr("role", "status")
                  .class("wb-muted text-xs")
                  .children("Comment posted"),
              ]
            : []),
          button(h, {
            type: "submit",
            variant: "primary",
            disabled: Option.isSome(editor.postingId) || !draft?.body.trim(),
            label:
              Option.getOrUndefined(editor.postingId) === trip.trip_id
                ? "Posting…"
                : "Post comment",
          }),
        ),
    ],
  });
}
