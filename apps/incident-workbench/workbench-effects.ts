import { Effect, Layer, Schema as S, Stream } from "effect";
import { Command, Subscription } from "effect/ui";
import {
  frameCommands,
  frameSubscriptions,
} from "@dsiem/workbench-ui/workspace-frame";
import * as Layout from "@dsiem/workbench-ui/frame-layout";
import * as Theme from "@dsiem/workbench-ui/frame-theme";
import { pipelineSubscriptions } from "./rule-pipeline";
import { pipelineExport } from "./pipeline-export";
import { referenceSubscriptions } from "./rule-run";
import {
  investigationSubscriptions,
  TelemetryWorker,
} from "./investigation-source";
import { Change, Snapshot } from "./changes";
import { Destination, Filters, M, type Msg } from "./model";
import { read, write } from "./storage";
import { DraftState, writeDrafts } from "./drafts";
import { Workbench } from "./workbench";

export const layout = (message: Layout.Message) => M.Layout({ message });
export const theme = (message: Theme.Message) => M.Theme({ message });
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "Could not save changes.";
class PersistDrafts extends Command.Service<PersistDrafts>()("PersistDrafts", {
  args: { state: DraftState },
  success: S.Union([M.cases.DraftStored, M.cases.DraftStorageFailed]),
}) {}
const persistDrafts = PersistDrafts.toLayer(
  Effect.succeed(({ state }) =>
    Effect.try(() => writeDrafts(sessionStorage, state)).pipe(
      Effect.match({
        onSuccess: () => M.DraftStored(),
        onFailure: () => M.DraftStorageFailed(),
      }),
    ),
  ),
);
export const persist = (m: DraftState) =>
  PersistDrafts.make({
    state: {
      drafts: m.drafts,
      conclusionDrafts: m.conclusionDrafts,
      draftBases: m.draftBases,
      omittedPins: m.omittedPins,
      recoveredNotes: m.recoveredNotes,
      ticketDrafts: m.ticketDrafts,
    },
  });
export class RememberFilters extends Command.Service<RememberFilters>()(
  "RememberFilters",
  {
    args: {
      path: S.String,
      filters: Filters,
      push: S.optionalKey(S.Boolean),
      top: S.optionalKey(S.Boolean),
      destination: S.optionalKey(Destination),
    },
  },
) {}
const remember = RememberFilters.toLayer(
  Effect.succeed(({ path, filters, push, destination, top }) =>
    Effect.sync(() => {
      const hash = "#" + path + "?" + new URLSearchParams(filters);
      if (push) history.pushState(null, "", hash);
      else history.replaceState(null, "", hash);
      if (top) window.scrollTo(0, 0);
      if (destination)
        requestAnimationFrame(() => {
          const target = document.getElementById("study-" + destination);
          if (!target) return;
          const top = target.getBoundingClientRect().top;
          if (
            destination !== "panel" ||
            top < parseFloat(getComputedStyle(target).scrollMarginTop) ||
            top >= window.innerHeight
          ) {
            target.focus({ preventScroll: true });
            target.scrollIntoView({ block: "start" });
          }
        });
    }),
  ),
);
export class FocusContext extends Command.Service<FocusContext>()(
  "FocusContext",
  {
    args: { id: S.String },
  },
) {}
const focusContext = FocusContext.toLayer(
  Effect.succeed(({ id }) =>
    Effect.sync(() => {
      requestAnimationFrame(() => document.getElementById(id)?.focus());
    }),
  ),
);
export class RevealRow extends Command.Service<RevealRow>()("RevealRow", {
  args: { id: S.String },
}) {}
const revealRow = RevealRow.toLayer(
  Effect.succeed(({ id }) =>
    Effect.sync(() => {
      requestAnimationFrame(() => {
        const row = document.getElementById("row-" + id);
        row?.scrollIntoView({
          block: id === "reference-results" ? "start" : "nearest",
        });
        const details = row
          ?.closest(".iw-inbox")
          ?.querySelector<HTMLElement>("#incident-details");
        if (!details) return;
        const { top } = details.getBoundingClientRect();
        const margin = parseFloat(
          getComputedStyle(details).scrollMarginBlockStart,
        );
        if (top < margin || top >= window.innerHeight) {
          details.focus({ preventScroll: true });
          details.scrollIntoView({ block: "start" });
        }
      });
    }),
  ),
);
class RevealComment extends Command.Service<RevealComment>()("RevealComment", {
  args: { id: S.String },
}) {}
const revealComment = RevealComment.toLayer(
  Effect.succeed(({ id }) =>
    Effect.sync(() => {
      requestAnimationFrame(() =>
        document
          .getElementById("comment-" + id)
          ?.scrollIntoView({ block: "center" }),
      );
    }),
  ),
);
export const reveal = (filters: typeof Filters.Type) =>
  filters.comment ? [RevealComment.make({ id: filters.comment })] : [];
export class RememberResponder extends Command.Service<RememberResponder>()(
  "RememberResponder",
  {
    args: { name: S.String },
  },
) {}
const rememberResponder = RememberResponder.toLayer(
  Effect.succeed(({ name }) =>
    Effect.sync(() => {
      try {
        localStorage.setItem("incident-workbench.responder", name);
      } catch {
        /* The selected responder still applies in this tab. */
      }
    }),
  ),
);
export class ExportRules extends Command.Service<ExportRules>()("ExportRules", {
  args: { snapshot: Snapshot },
}) {}
const download = ExportRules.toLayer(
  Effect.succeed(({ snapshot }) =>
    Effect.sync(() => {
      const blob = new Blob([pipelineExport(snapshot.workspace)], {
        type: "application/json",
      });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = "rules-" + snapshot.revision + ".json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    }),
  ),
);
export class Save extends Command.Service<Save>()("Save", {
  args: {
    revision: S.Int,
    change: Change,
    draftKey: S.NullOr(S.String),
    ruleKey: S.NullOr(S.String),
  },
  success: S.Union([M.cases.Saved, M.cases.Failed]),
}) {}
const saves = Save.toLayer(
  Effect.succeed(({ revision, change, draftKey, ruleKey }) =>
    Effect.tryPromise(() => write(revision, change)).pipe(
      Effect.matchEffect({
        onSuccess: (snapshot) =>
          Effect.succeed(M.Saved({ snapshot, change, draftKey, ruleKey })),
        onFailure: (e) =>
          Effect.tryPromise(read).pipe(
            Effect.orElseSucceed(() => null),
            Effect.map((latest) =>
              M.Failed({
                error: errorText(e.cause),
                latest,
                ...(change.kind === "conclusion"
                  ? { conclusionId: change.id }
                  : {}),
              }),
            ),
          ),
      }),
    ),
  ),
);
const refresh = Stream.tick("5 seconds").pipe(
  Stream.mapEffect(() =>
    Effect.tryPromise(read).pipe(
      Effect.match({
        onSuccess: (snapshot) => M.Refresh({ snapshot, now: Date.now() }),
        onFailure: () => M.Offline(),
      }),
    ),
  ),
);
const warnAboutDrafts = Subscription.make(
  "unsaved-rule",
  Stream.fromEffect(
    Effect.callback<never>(() => {
      const warn = (event: BeforeUnloadEvent) => {
        event.preventDefault();
        event.returnValue = true;
      };
      window.addEventListener("beforeunload", warn);
      return Effect.sync(() =>
        window.removeEventListener("beforeunload", warn),
      );
    }),
  ),
);

export const subscriptions = Workbench.subscriptions(({ model }) => [
  Object.keys(model.ruleEdits).length > 0 && warnAboutDrafts,
  ...investigationSubscriptions(model),
  ...referenceSubscriptions(model),
  ...pipelineSubscriptions(model),
  ...frameSubscriptions<Msg>(layout, theme),
  Subscription.make(
    "navigation",
    Stream.fromEventListener(window, "hashchange").pipe(
      Stream.tap(() => Effect.sync(() => window.scrollTo(0, 0))),
      Stream.map(() => M.Navigate({ hash: location.hash })),
    ),
  ),
  Subscription.make("refresh", refresh),
]);
export const commands = Layer.mergeAll(
  frameCommands,
  TelemetryWorker.layer,
  saves,
  remember,
  focusContext,
  revealRow,
  revealComment,
  rememberResponder,
  download,
  persistDrafts,
);
