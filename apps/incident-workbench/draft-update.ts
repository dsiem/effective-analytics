import { Workbench } from "./workbench";
import { persist, FocusContext } from "./workbench-effects";
import {
  editTicket,
  clearTicket,
  ticketDraftKey,
  ticketBaseline,
  hasTicketEdits,
  resolveEvidence,
  openTicket,
} from "./drafts";
export const draftUpdates = {
  EditConclusion: Workbench.update("EditConclusion", ($, msg) => {
    const m = $.model;
    if (m.saving) return m;
    const conclusionDrafts = { ...m.conclusionDrafts };
    if (msg.draft) conclusionDrafts[msg.id] = msg.draft;
    else delete conclusionDrafts[msg.id];
    const next = { ...m, conclusionDrafts };
    const step = $.evolve(next).run(persist(next));
    return msg.discard
      ? step
          .evolve({
            contextPanel: { kind: "conclusion", editing: false },
            conclusionError: null,
          })
          .run(FocusContext.make({ id: "conclusion-heading" }))
      : step;
  }),
  TogglePin: Workbench.update("TogglePin", ($, msg) => {
    const m = $.model;
    const next = {
      ...m,
      omittedPins: m.omittedPins.includes(msg.id)
        ? m.omittedPins.filter((id) => id !== msg.id)
        : [...m.omittedPins, msg.id],
    };
    return $.evolve(next).run(persist(next));
  }),
  DraftNote: Workbench.update("DraftNote", ($, msg) => {
    const m = $.model;
    const pin = m.snapshot.workspace.pins?.find((p) => String(p.id) === msg.id);
    const next = {
      ...m,
      drafts: { ...m.drafts, [msg.id]: msg.note },
      draftBases: {
        ...m.draftBases,
        [msg.id]: m.draftBases[msg.id] ?? pin?.note ?? "",
      },
    };
    return $.evolve(next).run(persist(next));
  }),
  DiscardPinNote: Workbench.update("DiscardPinNote", ($, msg) => {
    const m = $.model;
    const drafts = { ...m.drafts },
      draftBases = { ...m.draftBases };
    delete drafts[msg.id];
    delete draftBases[msg.id];
    const next = { ...m, drafts, draftBases };
    return $.evolve(next).run(persist(next));
  }),
  EditTicket: Workbench.update("EditTicket", ($, msg) => {
    const m = $.model;
    if (m.saving) return m;
    const next = hasTicketEdits(msg.draft)
      ? editTicket(m, msg.draft, m.snapshot)
      : clearTicket(m, msg.draft);
    const recoveredNotes = { ...m.recoveredNotes };
    if (msg.recovered !== undefined) delete recoveredNotes[msg.recovered];
    const updated = { ...next, recoveredNotes };
    return $.evolve({
      ...updated,
      modal: m.modal ? msg.draft : null,
    }).run(persist(updated));
  }),
  DiscardTicket: Workbench.update("DiscardTicket", ($, msg) => {
    const m = $.model;
    if (m.saving) return m;
    const next = clearTicket(m, msg.draft);
    return $.evolve({
      ...next,
      modal: null,
      confirmingDiscard: null,
      error: "",
    }).run(persist(next));
  }),
  ResolveEvidence: Workbench.update("ResolveEvidence", ($, msg) => {
    const m = $.model;
    if (m.saving) return m;
    const draft = resolveEvidence(msg.draft, msg.regenerate);
    const next = editTicket(m, draft, m.snapshot);
    return $.evolve({ ...next, modal: m.modal ? draft : null }).run(
      persist(next),
    );
  }),
  RebaseTicket: Workbench.update("RebaseTicket", ($, msg) => {
    const m = $.model;
    if (m.saving) return m;
    const key = ticketDraftKey(msg.draft);
    const next = {
      ...m,
      ticketDrafts: {
        ...m.ticketDrafts,
        [key]: {
          modal: msg.draft,
          baseline: ticketBaseline(msg.draft, m.snapshot),
        },
      },
    };
    return $.evolve({ ...next, error: "" }).run(persist(next));
  }),
  DraftStored: Workbench.update("DraftStored", ($) => {
    const m = $.model;
    return m;
  }),
  DraftStorageFailed: Workbench.update("DraftStorageFailed", ($) => {
    return $.evolve({
      error:
        "Could not save your draft in this tab. Keep this page open until you save your changes.",
    });
  }),
  ConfirmDiscard: Workbench.update("ConfirmDiscard", ($, msg) => {
    const m = $.model;
    return m.saving ? m : $.evolve({ confirmingDiscard: msg.key });
  }),
  Open: Workbench.update("Open", ($, msg) => {
    const m = $.model;
    if (m.saving) return m;
    if (!msg.modal || msg.modal.kind === "observation")
      return $.evolve({
        modal: msg.modal,
        confirmingDiscard: null,
        error: "",
      });
    const modal = openTicket(m, msg.modal);
    const next = hasTicketEdits(modal)
      ? editTicket(m, modal, m.snapshot)
      : clearTicket(m, modal);
    return $.evolve({
      ...next,
      ...(modal.kind === "triage" && modal.ids.length === 1
        ? {
            modal: null,
            contextPanel: null,
            details: {
              id: modal.ids[0]!,
              ...(modal.source !== undefined && { source: modal.source }),
            },
            split: true,
          }
        : { modal }),
      confirmingDiscard: null,
      error: "",
    }).run(persist(next));
  }),
};
