import { Schema as S } from "effect";
import { Html } from "effect/ui/html";
import { Snapshot } from "./changes";
import { Model, M } from "./model";

export const Workbench = Html.component({
  name: "IncidentWorkbench",
  restore: false,
  props: S.Struct({ snapshot: Snapshot }),
  model: Model,
  message: M,
});
