import type { H } from "@dsiem/workbench-ui";
import { owners, type Incident } from "./domain";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import { M, type Msg, type Model } from "./model";
import { options, select } from "./ui";

export function assignmentControl(h: H<Msg>, incident: Incident) {
  const choices = [...new Set([...owners, incident.owner].filter(Boolean))];
  return select(
    h,
    "Assign " + incident.id,
    incident.owner,
    [["", "Unassigned"], ...options(choices)],
    (owner) =>
      M.Save({
        change: {
          kind: "triage",
          ids: [incident.id],
          patch: { owner },
          note: "",
        },
      }),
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
