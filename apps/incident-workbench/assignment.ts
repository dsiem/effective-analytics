import type { H } from "@dsiem/workbench-ui";
import { owners, type Incident } from "./domain";
import { M, type Msg } from "./model";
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
