import { Result } from "effect";
import {
  button,
  dialog,
  dialogHeader,
} from "@dsiem/workbench-ui/workspace-frame";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { affected } from "./changes";
import {
  contextMinutes,
  ingest,
  units,
  type Observation,
  type Workspace,
} from "./domain";
import {
  prepareObservation,
  signals,
  type ObservationDraft,
} from "./editor-drafts";
import { editorFields } from "./editor-fields";
import { field } from "./ui";

export function observationEditor<M>(
  h: Html.H<M>,
  draft: ObservationDraft,
  workspace: Workspace,
  actions: {
    now: number;
    saving: boolean;
    error: string;
    close: M;
    change: (draft: ObservationDraft) => M;
    submit: (observation: Observation) => M;
  },
): View.Content<M> {
  const { input, select } = editorFields(h);
  const sample = prepareObservation(draft);
  const hits = Result.isFailure(sample)
    ? []
    : affected(workspace, ingest(workspace, sample.success, actions.now));
  const count = new Set(hits.map((item) => item.ruleId)).size;
  const existing = new Set(workspace.incidents.map((item) => item.id));
  const send = Result.isFailure(sample)
    ? undefined
    : actions.submit(sample.success);
  const controls = [
    h.div.class("iw-pair").children(
      input("Device", draft.device, (device) =>
        actions.change({ ...draft, device }),
      ),
      input("Software version (optional)", draft.version, (version) =>
        actions.change({ ...draft, version }),
      ),
    ),
    select("Signal", signals, draft.signal, (signal) =>
      actions.change({ ...draft, signal }),
    ),
    draft.signal === "Log"
      ? field(
          h,
          "Log line",
          h.textarea
            .class("wb-input")
            .value(draft.log)
            .on("input", (e) => actions.change({ ...draft, log: e.value })),
        )
      : h.div.class("iw-pair").children(
          input(
            "Previous reading (" + units[draft.signal].trim() + ")",
            draft.previous,
            (previous) => actions.change({ ...draft, previous }),
            true,
          ),
          input(
            "Current reading (" + units[draft.signal].trim() + ")",
            draft.value,
            (value) => actions.change({ ...draft, value }),
            true,
          ),
        ),
    h.div.attr("role", "status").children(
      Result.isFailure(sample)
        ? sample.failure
        : hits.length === 0
          ? "No enabled demo rules change the inbox."
          : h.strong.children(
              count + (count === 1 ? " matching rule" : " matching rules"),
            ),
      hits.map((item) =>
        h.p
          .class("wb-caption")
          .children(
            existing.has(item.id)
              ? "Reclassify " + item.id + " as "
              : "Create ",
            item.title,
            " · ",
            item.severity,
            " · ",
            item.resolution
              ? "Resolved (" + item.resolution + ")"
              : item.status,
          ),
      ),
    ),
  ];
  return dialog(h, {
    id: "telemetry-editor",
    className: "wb-dialog-panel iw-dialog",
    onClose: actions.close,
    children: (heading) => [
      dialogHeader(h, {
        title: heading.children("Submit telemetry"),
        description: `The local demo can create or reclassify an incident. Even unmatched samples provide context for the same device for ${contextMinutes} minutes.`,
        disabled: actions.saving,
        onClose: actions.close,
      }),
      h.form
        .class("iw-form")
        .on("submit", () => (actions.saving ? undefined : send), {
          preventDefault: true,
        })
        .children(
          controls,
          actions.error &&
            h.p.class("iw-error").attr("role", "alert").children(actions.error),
          h.div.class("iw-actions").children(
            button(h, {
              label: "Cancel",
              onClick: actions.close,
              disabled: actions.saving,
            }),
            button(h, {
              label: "Submit telemetry",
              variant: "primary",
              type: "submit",
              busy: actions.saving,
              disabled: send === undefined,
            }),
          ),
        ),
    ],
  });
}
