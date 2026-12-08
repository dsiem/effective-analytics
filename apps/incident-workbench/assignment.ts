import type { H } from "@dsiem/workbench-ui";
import type { Incident } from "./domain";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import { M, type Msg, type Model } from "./model";
import { assignee } from "./assignee";

export function assignmentControl(h: H<Msg>, m: Model, incident: Incident) {
  return assignee(
    h,
    m.snapshot.workspace.incidents,
    "Assign " + incident.id,
    incident.owner,
    (owner) =>
      owner && owner !== m.responder && owner !== incident.owner
        ? M.Open({
            modal: {
              kind: "triage",
              ids: [incident.id],
              patch: { owner },
              note: "",
            },
          })
        : M.Save({
            change: {
              kind: "triage",
              ids: [incident.id],
              patch: { owner },
              note: "",
            },
          }),
    { disabled: m.saving },
  );
}

export function claim(h: H<Msg>, m: Model, i: Incident) {
  return (
    !i.owner &&
    i.status !== "Resolved" &&
    button(h, {
      label: "Assign to me",
      disabled: m.saving,
      onClick: M.Save({
        change: {
          kind: "triage",
          ids: [i.id],
          patch: { owner: m.responder },
          note: "",
        },
      }),
    }).attr("title", "Assign to " + m.responder)
  );
}
