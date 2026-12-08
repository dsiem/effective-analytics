import { Effect, Schema as S } from "effect";
import { Patch, Report } from "./changes";
import type { Snapshot } from "./changes";
import { ConclusionEdit } from "./conclusion";

export const TicketDraft = S.Union([
  S.Struct({
    kind: S.Literal("report"),
    fields: Report,
    source: S.optionalKey(S.String),
    generated: S.optionalKey(S.String),
    regeneration: S.optionalKey(S.String),
  }),
  S.Struct({
    kind: S.Literal("triage"),
    ids: S.Array(S.String),
    patch: Patch,
    note: S.String,
    source: S.optionalKey(S.String),
    generated: S.optionalKey(S.String),
    regeneration: S.optionalKey(S.String),
  }),
]);
export type TicketDraft = typeof TicketDraft.Type;
export const DraftState = S.Struct({
  conclusionDrafts: S.Record(S.String, ConclusionEdit).pipe(
    S.withDecodingDefaultKey(Effect.succeed({})),
  ),
  drafts: S.Record(S.String, S.String),
  draftBases: S.Record(S.String, S.String),
  omittedPins: S.Array(S.Int),
  handoffNotes: S.Record(S.String, S.String),
  ticketDrafts: S.Record(
    S.String,
    S.Struct({ modal: TicketDraft, baseline: S.String }),
  ),
});
export type DraftState = typeof DraftState.Type;
export const emptyDrafts = (): DraftState => ({
  conclusionDrafts: {},
  drafts: {},
  draftBases: {},
  omittedPins: [],
  handoffNotes: {},
  ticketDrafts: {},
});
export const ticketDraftKey = (draft: TicketDraft) =>
  draft.kind === "report"
    ? "report:" + (draft.source ?? "manual")
    : JSON.stringify([
        draft.source === undefined ? "triage" : "handoff:" + draft.source,
        ...[...draft.ids].sort(),
      ]);
export const ticketBaseline = (draft: TicketDraft, snapshot: Snapshot) =>
  draft.kind === "report"
    ? ""
    : JSON.stringify(
        [...draft.ids].sort().map((id) => {
          const i = snapshot.workspace.incidents.find((item) => item.id === id);
          return i
            ? [id, i.status, i.severity, i.owner, i.resolution]
            : [id, null];
        }),
      );
const storageKey = "incident-workbench.drafts.v1";
export function readDrafts(storage: Pick<Storage, "getItem">): DraftState {
  try {
    const raw = storage.getItem(storageKey);
    return raw
      ? S.decodeUnknownSync(DraftState)(JSON.parse(raw))
      : emptyDrafts();
  } catch {
    return emptyDrafts();
  }
}
export function writeDrafts(
  storage: Pick<Storage, "setItem">,
  state: DraftState,
) {
  storage.setItem(storageKey, JSON.stringify(state));
}
export function editTicket(
  state: DraftState,
  modal: TicketDraft,
  snapshot: Snapshot,
): DraftState {
  const key = ticketDraftKey(modal);
  return {
    ...state,
    ticketDrafts: {
      ...state.ticketDrafts,
      [key]: {
        modal,
        baseline:
          state.ticketDrafts[key]?.baseline ?? ticketBaseline(modal, snapshot),
      },
    },
  };
}
export function clearTicket(state: DraftState, modal: TicketDraft): DraftState {
  const ticketDrafts = { ...state.ticketDrafts };
  delete ticketDrafts[ticketDraftKey(modal)];
  return { ...state, ticketDrafts };
}

export function hasTicketEdits(draft: TicketDraft) {
  return draft.kind === "triage"
    ? Object.keys(draft.patch).length > 0 || !!draft.note.trim()
    : !!(
        draft.fields.title ||
        draft.fields.description ||
        draft.fields.device ||
        draft.fields.version ||
        draft.fields.owner ||
        draft.fields.severity !== "Unrated"
      );
}
export function resolveHandoff(
  draft: TicketDraft,
  regenerate: boolean,
): TicketDraft {
  if (draft.regeneration === undefined) return draft;
  const { regeneration, ...rest } = draft;
  return rest.kind === "triage"
    ? {
        ...rest,
        generated: regeneration,
        note: regenerate ? regeneration : rest.note,
      }
    : {
        ...rest,
        generated: regeneration,
        fields: {
          ...rest.fields,
          description: regenerate ? regeneration : rest.fields.description,
        },
      };
}
