import "@dsiem/workbench-ui/styles.css";
import { Effect, Layer, Schema as S, Stream } from "effect";
import { Command, Component, Subscription } from "effect/ui";
import { BrowserHost, Html } from "effect/ui/html";
import { icon } from "@dsiem/ui-controls";
import {
  FrameBrowser,
  frameCommands,
  frameSubscriptions,
  readFramePreferences,
  workspaceFrame,
  button,
} from "@dsiem/workbench-ui/workspace-frame";
import * as Layout from "@dsiem/workbench-ui/frame-layout";
import * as Theme from "@dsiem/workbench-ui/frame-theme";
import {
  pipelinePanel,
  pipelineSubscriptions,
  currentFingerprint,
} from "./rule-pipeline";
import { pipelineExport } from "./pipeline-export";
import { reviewPanel } from "./rule-review";
import { referenceSubscriptions } from "./rule-run";
import { ruleLocation, familyNumber, withCandidate } from "./rule-workspace";
import { referenceResults } from "./rule-check-view";
import { analytics } from "./analytics";
import { plane } from "./plane";
import { capture, study } from "./study";
import { check, checkKey, hypotheses } from "./hypotheses";
import { investigation } from "./investigation";
import { context, investigationSubscriptions } from "./investigation-source";
import { inbox } from "./inbox";
import { prepareExample } from "./rule-example-editor";
import { editor, newRule, newObservation } from "./rule-editor";
import { ticketDialog, openTickets, newReport } from "./tickets";
import { ruleDiscussion } from "./discussion-view";
import { discussionDrafts } from "./discussion-navigation";
import { mentionInbox } from "./mentions";
import { responders } from "./domain";
import {
  affected,
  checkRevision,
  isDiscussionChange,
  Change,
  Snapshot,
} from "./changes";
import { Destination, Filters, M, Model, route, type Msg } from "./model";
import { read, write } from "./storage";
import {
  DraftState,
  readDrafts,
  writeDrafts,
  editTicket,
  clearTicket,
  ticketDraftKey,
  ticketBaseline,
  hasTicketEdits,
  resolveHandoff,
} from "./handoff-drafts";
import { navigation, readResponder } from "./navigation";
import "./style.css";
import "./discussion.css";
import "./rule-editor.css";

const themeStorageKey = "incident-workbench.theme";
const layout = (message: Layout.Message) => M.Layout({ message });
const theme = (message: Theme.Message) => M.Theme({ message });
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "Could not save changes.";
class PersistDrafts extends Command.Service<PersistDrafts>()("PersistDrafts", {
  args: { state: DraftState },
  success: S.Union([M.cases.DraftStored, M.cases.DraftStorageFailed]),
}) {}
const persistDrafts = PersistDrafts.toLayer(
  Effect.succeed(({ state }) =>
    Effect.sync(() => {
      try {
        writeDrafts(sessionStorage, state);
        return M.DraftStored();
      } catch {
        return M.DraftStorageFailed();
      }
    }),
  ),
);
const persist = (m: DraftState) =>
  PersistDrafts.make({
    state: {
      drafts: m.drafts,
      conclusionDrafts: m.conclusionDrafts,
      draftBases: m.draftBases,
      omittedPins: m.omittedPins,
      handoffNotes: m.handoffNotes,
      ticketDrafts: m.ticketDrafts,
    },
  });
class RememberFilters extends Command.Service<RememberFilters>()(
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
class RevealRow extends Command.Service<RevealRow>()("RevealRow", {
  args: { id: S.String },
}) {}
const revealRow = RevealRow.toLayer(
  Effect.succeed(({ id }) =>
    Effect.sync(() => {
      requestAnimationFrame(() =>
        document.getElementById("row-" + id)?.scrollIntoView({
          block: id === "reference-results" ? "start" : "nearest",
        }),
      );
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
const reveal = (filters: typeof Filters.Type) =>
  filters.comment ? [RevealComment.make({ id: filters.comment })] : [];
class RememberResponder extends Command.Service<RememberResponder>()(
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
class ExportRules extends Command.Service<ExportRules>()("ExportRules", {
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
class Save extends Command.Service<Save>()("Save", {
  args: { revision: S.Int, change: Change },
  success: S.Union([M.cases.Saved, M.cases.Failed]),
}) {}
const saves = Save.toLayer(
  Effect.succeed(({ revision, change }) =>
    Effect.tryPromise(() => write(revision, change)).pipe(
      Effect.matchEffect({
        onSuccess: (snapshot) => Effect.succeed(M.Saved({ snapshot, change })),
        onFailure: (e) =>
          Effect.tryPromise(read).pipe(
            Effect.match({
              onSuccess: (latest) =>
                M.Failed({ error: errorText(e.cause), latest }),
              onFailure: () =>
                M.Failed({ error: errorText(e.cause), latest: null }),
            }),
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
function view(h: Html.H<Msg>, m: Model) {
  const w = m.snapshot.workspace;
  const page = m.path.startsWith("rule/")
    ? "rule"
    : m.path === "mentions" ||
        m.path === "observations" ||
        m.path === "telemetry" ||
        m.path === "rules" ||
        m.path === "dashboard"
      ? m.path
      : "inbox";
  const days = m.filters.days === "7" ? 7 : 30;
  const incident =
    page === "telemetry" && m.filters.incident
      ? w.incidents.find((i) => i.id === m.filters.incident)
      : undefined;
  const active = incident
    ? "inbox"
    : page === "observations"
      ? "telemetry"
      : page === "rule"
        ? "rules"
        : page;
  const close = M.Open({ modal: null });
  const edit = (draft: ReturnType<typeof newRule>) =>
    M.Open({ modal: { kind: "editor", draft } });
  const modal = m.modal;
  const location = ruleLocation(m);
  const run =
    m.referenceRun?.revision === checkRevision(m.snapshot)
      ? m.referenceRun
      : null;
  function author() {
    const { id, parent, key } = location;
    const existing = w.rules.find((r) => r.id === id);
    if (id && !existing) return h.p.children("Rule unavailable.");
    const saved = m.ruleEdits[key];
    const draft = saved?.draft ?? newRule(existing, parent);
    const family = id || (draft.kind === "rule" ? draft.parentId : null) || "";
    const back = id || parent;
    return h.div.children(
      h.a
        .class("ir-back ir-inline")
        .attr("href", (back ? "#rule/" + back : "#rules") + "?days=" + days)
        .children(icon(h, "chevron-left"), back ? "Back to rule" : "All rules"),
      editor(h, draft, w, {
        now: m.now,
        saving: m.saving,
        stale: !!saved && saved.version !== familyNumber(w, family),
        change: (draft) => M.EditDefinition({ draft }),
        close: M.CancelDefinition(),
        save: (rule, example) =>
          M.Save({
            change: { kind: "rule", rule, ...(example ? { example } : {}) },
          }),
        preview: (rule) => M.PreviewDefinition({ rule }),
        checking: run?.outcome === null,
        results: referenceResults(h, withCandidate(w, run?.candidate), run),
        submit: (observation) =>
          M.Save({ change: { kind: "observe", observation } }),
      }),
    );
  }

  const nav = navigation(h, m, active, days);
  return workspaceFrame(h, {
    brand: {
      name: "Incidents",
      description: "",
      href: "#dashboard",
      icon: "activity",
    },
    links: nav.links,
    current: nav.current,
    layout: m.layout,
    onLayout: layout,
    theme: m.theme,
    onTheme: theme,
    headerActions: [
      nav.action,
      page === "inbox" &&
        button(h, {
          label: h.span
            .class("iw-line")
            .children(icon(h, "plus"), "Report incident"),
          variant: "primary",
          onClick: newReport,
        }),
    ],
    workspaceProfile: {
      name: "Sample fleet",
      subtitle: import.meta.env.DEV ? "Local API" : "Browser storage",
      detail: m.offline
        ? "Offline. Showing the last saved data."
        : "Checks for changes every 5 seconds.",
    },
    content: [
      m.offline &&
        h.p
          .class("iw-error")
          .attr("role", "alert")
          .children(
            "Could not refresh the workspace. Showing the last saved data.",
          ),
      !modal &&
        !nav.editor &&
        m.error &&
        h.p.class("iw-error").attr("role", "alert").children(m.error),
      m.notice &&
        h.div
          .class("iw-notice", m.notice.evidence && "iw-pin-notice")
          .attr("role", "status")
          .children(
            h.span.children(m.notice.text),
            m.notice.evidence &&
              button(h, {
                label: "Review evidence",
                onClick: M.Study({
                  filters: { ...m.filters, lens: "evidence" },
                  replace: false,
                  destination: "panel",
                }),
              }),
            m.notice.ids.map((id) =>
              button(h, {
                label:
                  "Open " +
                  id +
                  " · " +
                  (w.incidents.find((i) => i.id === id)?.title ?? ""),
                onClick: openTickets([id]),
              }),
            ),
            button(h, {
              label: "Dismiss",
              variant: "ghost",
              onClick: M.Dismiss(),
            }),
          ),
      page === "mentions"
        ? mentionInbox(h, m)
        : page === "inbox"
          ? inbox(h, m)
          : page === "telemetry"
            ? plane(h, m, edit(newObservation()))
            : page === "observations"
              ? investigation(h, m, edit(newObservation()))
              : location.editing
                ? author()
                : analytics(h, w, page, m.path.slice(5), days, m.now, {
                    dismissResults: M.CloseChecks(),
                    run: (id) => M.RunReferences({ id, baseline: null }),
                    fingerprint: currentFingerprint(m),
                    pipelinePanel: (id) => pipelinePanel(h, m, id),
                    discussionPanel: (id) => ruleDiscussion(h, m, id),
                    reviewPanel: (id) => reviewPanel(h, m, id),
                    referenceRun: run,
                    section: m.filters.view ?? "definition",
                    scope: m.filters.scope ?? "all",
                    filterScope: (scope) =>
                      M.Filter({ filters: { ...m.filters, scope } }),
                    period: (days) =>
                      M.Filter({
                        filters: { ...m.filters, days: String(days) },
                      }),
                    query: m.filters.q ?? "",
                    search: (q) => M.Filter({ filters: { ...m.filters, q } }),
                    observe: edit(newObservation()),
                    toggle: (id) =>
                      M.Save({ change: { kind: "toggleRule", id } }),
                  }),
    ],
    overlays: nav.editor
      ? [nav.editor]
      : modal
        ? [
            modal.kind === "editor"
              ? editor(h, modal.draft, w, {
                  change: edit,
                  close,
                  now: m.now,
                  saving: m.saving,
                  error: m.error,
                  save: (rule) => M.Save({ change: { kind: "rule", rule } }),
                  submit: (observation) =>
                    M.Save({ change: { kind: "observe", observation } }),
                })
              : ticketDialog(h, m, modal),
          ]
        : [],
  });
}
const App = Html.component({
  name: "IncidentWorkbench",
  restore: false,
  props: S.Struct({ snapshot: Snapshot }),
  model: Model,
  message: M,
})
  .make({
    init: ($) => {
      const prefs = readFramePreferences(themeStorageKey);
      const restored = Theme.restore(Theme.init(), prefs.themePreference);
      const initial = route(location.hash);
      return $.set({
        ...initial,
        commentDrafts: discussionDrafts(
          $.props.snapshot.workspace,
          {},
          initial,
        ),
        responder: readResponder(),
        pinName: null,
        snapshot: $.props.snapshot,
        now: Date.now(),
        investigation: null,
        ruleEdits: {},
        reviewer: "",
        releaseForm: null,
        checkerJson: "",
        fingerprint: null,
        reviewNote: "",
        referenceRun: null,
        openReviewCheck: null,
        back: [],
        checks: {},
        ...readDrafts(sessionStorage),
        scopeOpen: false,
        scopeSearch: "",
        visibleEvents: 40,
        attempt: 0,
        selected: [],
        preview: null,
        split: true,
        handoffOpen: null,
        collapsedGroups: [],
        filtering: false,
        layout: Layout.restore(Layout.init(), prefs),
        theme: restored.model,
        modal: null,
        confirmingDiscard: false,
        saving: false,
        savingRuleKey: null,
        error: "",
        notice: null,
        offline: false,
      }).run(...(restored.commands ?? []), ...reveal(initial.filters));
    },
    update: ($, msg) => {
      const m = $.model;
      switch (msg._tag) {
        case "CommentDraft":
          return $.evolve({
            commentDrafts: { ...m.commentDrafts, [msg.key]: msg.text },
          });
        case "Responder": {
          const responder = responders.find((name) => name === msg.name);
          return responder && !m.saving
            ? $.evolve({ responder }).run(
                RememberResponder.make({ name: responder }),
              )
            : m;
        }
        case "NameView":
          return m.saving ? m : $.evolve({ pinName: msg.name, error: "" });
        case "ToggleGroup":
          return $.evolve({
            collapsedGroups: m.collapsedGroups.includes(msg.group)
              ? m.collapsedGroups.filter((group) => group !== msg.group)
              : [...m.collapsedGroups, msg.group],
          });
        case "Layout": {
          const next = Layout.update(m.layout, msg.message);
          return $.evolve({ layout: next.model }).run(...(next.commands ?? []));
        }
        case "Theme": {
          const next = Theme.update(m.theme, msg.message);
          return $.evolve({ theme: next.model }).run(...(next.commands ?? []));
        }
        case "ToggleScope":
          return $.evolve({ scopeOpen: !m.scopeOpen, scopeSearch: "" });
        case "ScopeSearch":
          return $.evolve({ scopeSearch: msg.text });
        case "StartDefinition": {
          if (m.saving) return m;
          const { id } = msg;
          const w = m.snapshot.workspace;
          const target = {
            path: id ? "rule/" + id : "rules",
            filters: { view: "edit" },
          };
          const { key } = ruleLocation(target);
          const previous = m.ruleEdits[key];
          const draft =
            previous?.draft ?? newRule(w.rules.find((r) => r.id === id));
          if (draft.kind !== "rule") return m;
          if (draft.example)
            return $.evolve({
              ...target,
              referenceRun: null,
              error:
                "This draft already has an investigation example. Save or detach it before adding another.",
            }).run(RememberFilters.make({ ...target, top: true, push: true }));
          const input = prepareExample(m, study(w, m.filters));
          const edited = {
            ...draft,
            description: draft.description || input.name,
            example: { input, offset: 0 },
          };
          return $.evolve({
            ...target,
            ruleEdits: {
              ...m.ruleEdits,
              [key]: {
                draft: edited,
                version: previous?.version ?? familyNumber(w, id),
              },
            },
            referenceRun: null,
            notice: null,
            error: "",
          }).run(RememberFilters.make({ ...target, top: true, push: true }));
        }
        case "EditDefinition": {
          if (msg.draft.kind !== "rule" || m.saving) return m;
          const { key, id } = ruleLocation(m);
          const previous = m.ruleEdits[key];
          const version =
            previous?.draft.kind === "rule" &&
            previous.draft.parentId === msg.draft.parentId
              ? previous.version
              : familyNumber(
                  m.snapshot.workspace,
                  id || msg.draft.parentId || "",
                );
          return $.evolve({
            ruleEdits: { ...m.ruleEdits, [key]: { draft: msg.draft, version } },
            referenceRun: null,
            error: "",
          });
        }
        case "CancelDefinition": {
          const { key, id, parent } = ruleLocation(m);
          const edits = { ...m.ruleEdits };
          delete edits[key];
          const target = {
            path: id || parent ? "rule/" + (id || parent) : "rules",
            filters: { days: m.filters.days ?? "30" },
          };
          return $.evolve({
            ...target,
            ruleEdits: edits,
            referenceRun: null,
            error: "",
          }).run(RememberFilters.make({ ...target, top: true }));
        }
        case "ShowReviewCheck":
          return $.evolve({ openReviewCheck: msg.key });
        case "CloseChecks":
          return $.evolve({ referenceRun: null });
        case "PreviewDefinition":
          return $.evolve({
            referenceRun: {
              revision: checkRevision(m.snapshot),
              id: msg.rule.id,
              baseline: null,
              candidate: msg.rule,
              outcome: null,
            },
          });
        case "ReleaseInput":
          return $.evolve({ releaseForm: msg.form });
        case "CheckerInput":
          return $.evolve({ checkerJson: msg.json, error: "" });
        case "Fingerprinted":
          return msg.revision === m.snapshot.revision
            ? $.evolve({
                fingerprint: { revision: msg.revision, hash: msg.hash },
              })
            : m;
        case "ExportRules":
          return $.evolve({}).run(ExportRules.make({ snapshot: m.snapshot }));
        case "ReviewInput":
          return $.evolve({
            reviewer: msg.reviewer,
            reviewNote: msg.reviewNote,
          });
        case "RunReferences":
          return $.evolve({
            referenceRun: {
              revision: checkRevision(m.snapshot),
              id: msg.id,
              baseline: msg.baseline,
              ...(msg.exampleId !== undefined && { exampleId: msg.exampleId }),
              outcome: null,
            },
          });
        case "ReferencesDone":
          return m.referenceRun?.revision === msg.revision &&
            m.referenceRun.id === msg.id &&
            m.referenceRun.exampleId === msg.exampleId &&
            m.referenceRun.baseline === msg.baseline
            ? $.evolve({
                referenceRun: { ...m.referenceRun, outcome: msg.outcome },
              }).run(RevealRow.make({ id: "reference-results" }))
            : m;
        case "Navigate": {
          const target = route(msg.hash);
          const sameRule =
            target.path.startsWith("rule/") &&
            target.path === m.path &&
            target.filters.view !== "edit" &&
            m.filters.view !== "edit";
          return $.evolve({
            ...target,
            commentDrafts: discussionDrafts(
              m.snapshot.workspace,
              m.commentDrafts,
              target,
            ),
            openReviewCheck: null,
            pinName: null,
            reviewer: sameRule ? m.reviewer : "",
            releaseForm: null,
            checkerJson: "",
            reviewNote: sameRule ? m.reviewNote : "",
            referenceRun: sameRule ? m.referenceRun : null,
            scopeOpen: false,
            scopeSearch: "",
            back: [],
            visibleEvents: 40,
            confirmingDiscard: false,
            preview: null,
            filtering: false,
            selected: [],
            modal: null,
            notice: null,
            error: "",
            layout: Layout.closeNavigation(m.layout),
          }).run(...reveal(target.filters));
        }
        case "Study":
        case "Undo": {
          const undo = msg._tag === "Undo";
          const filters = undo ? m.back.at(-1) : msg.filters;
          if (!filters) return m;
          const replace = undo || msg.replace;
          return $.evolve({
            filters,
            back: undo
              ? m.back.slice(0, -1)
              : replace
                ? m.back
                : [...m.back.slice(-29), m.filters],
            notice: null,
            error: "",
          }).run(
            RememberFilters.make({
              path: "telemetry",
              filters,
              push: !replace,
              ...(!undo && msg.destination
                ? { destination: msg.destination }
                : {}),
            }),
          );
        }
        case "ToggleHandoff":
          return $.evolve({ handoffOpen: msg.open });
        case "EditConclusion": {
          if (m.saving) return m;
          const conclusionDrafts = { ...m.conclusionDrafts };
          if (msg.draft) conclusionDrafts[msg.id] = msg.draft;
          else delete conclusionDrafts[msg.id];
          const next = { ...m, conclusionDrafts };
          return $.evolve(next).run(persist(next));
        }
        case "RunCheck": {
          const filters = { ...m.filters };
          delete filters.pin;
          const s = study(m.snapshot.workspace, filters);
          const test = hypotheses.find((h) => h.id === msg.id)!;
          const result = check(s, test);
          const finding = capture(
            s,
            m.snapshot.revision,
            result.title,
            result.body,
          );
          return $.evolve({
            filters,
            checks: { ...m.checks, [checkKey(s, msg.id)]: finding },
          }).run(RememberFilters.make({ path: "telemetry", filters }));
        }
        case "ToggleHandoffPin": {
          const next = {
            ...m,
            omittedPins: m.omittedPins.includes(msg.id)
              ? m.omittedPins.filter((id) => id !== msg.id)
              : [...m.omittedPins, msg.id],
          };
          return $.evolve(next).run(persist(next));
        }
        case "DraftNote": {
          const pin = m.snapshot.workspace.pins?.find(
            (p) => String(p.id) === msg.id,
          );
          const next = {
            ...m,
            drafts: { ...m.drafts, [msg.id]: msg.note },
            draftBases: {
              ...m.draftBases,
              [msg.id]: m.draftBases[msg.id] ?? pin?.note ?? "",
            },
          };
          return $.evolve(next).run(persist(next));
        }
        case "DiscardPinNote": {
          const drafts = { ...m.drafts },
            draftBases = { ...m.draftBases };
          delete drafts[msg.id];
          delete draftBases[msg.id];
          const next = { ...m, drafts, draftBases };
          return $.evolve(next).run(persist(next));
        }
        case "HandoffNote": {
          const next = {
            ...m,
            handoffNotes: { ...m.handoffNotes, [msg.key]: msg.note },
          };
          return $.evolve(next).run(persist(next));
        }
        case "DiscardHandoff": {
          const handoffNotes = { ...m.handoffNotes };
          delete handoffNotes[msg.key];
          const ticketDrafts = Object.fromEntries(
            Object.entries(m.ticketDrafts).filter(
              ([, draft]) => draft.modal.source !== msg.key,
            ),
          );
          const next = {
            ...m,
            handoffNotes,
            ticketDrafts,
            omittedPins: m.omittedPins.filter((id) => !msg.ids.includes(id)),
          };
          return $.evolve(next).run(persist(next));
        }
        case "EditTicket": {
          if (m.saving) return m;
          const next = hasTicketEdits(msg.modal)
            ? editTicket(m, msg.modal, m.snapshot)
            : clearTicket(m, msg.modal);
          return $.evolve({ ...next, modal: msg.modal }).run(persist(next));
        }
        case "DiscardTicket": {
          if (m.saving || !m.modal || m.modal.kind === "editor") return m;
          const next = clearTicket(m, m.modal);
          return $.evolve({
            ...next,
            modal: null,
            confirmingDiscard: false,
          }).run(persist(next));
        }
        case "ResolveHandoff": {
          if (m.saving || !m.modal || m.modal.kind === "editor") return m;
          const modal = resolveHandoff(m.modal, msg.regenerate);
          const next = editTicket(m, modal, m.snapshot);
          return $.evolve({ ...next, modal }).run(persist(next));
        }
        case "RebaseTicket": {
          if (!m.modal || m.modal.kind === "editor") return m;
          const key = ticketDraftKey(m.modal);
          const next = {
            ...m,
            ticketDrafts: {
              ...m.ticketDrafts,
              [key]: {
                modal: m.modal,
                baseline: ticketBaseline(m.modal, m.snapshot),
              },
            },
          };
          return $.evolve(next).run(persist(next));
        }
        case "DraftStored":
          return m;
        case "DraftStorageFailed":
          return $.evolve({
            error:
              "Could not save your draft in this tab. Keep this page open until you save your changes.",
          });
        case "Investigated":
          return m.path === "observations" && msg.answer.key === context(m).key
            ? $.evolve({ investigation: msg.answer })
            : m;
        case "MoreEvents":
          return $.evolve({ visibleEvents: m.visibleEvents + 40 });
        case "Retry":
          return $.evolve({ attempt: m.attempt + 1 });
        case "Filter":
          return $.evolve({
            filters: msg.filters,
            selected: msg.keepSelection ? m.selected : [],
            visibleEvents: msg.keepSelection ? m.visibleEvents : 40,
          }).run(
            RememberFilters.make({
              path: m.path,
              filters: msg.filters,
              push:
                m.path === "observations" &&
                m.filters.search === msg.filters.search,
            }),
          );
        case "Preview":
          return $.evolve({ preview: msg.id }).run(
            RevealRow.make({ id: msg.id }),
          );
        case "TogglePreview":
          return $.evolve({ split: !m.split });
        case "ToggleFilters":
          return $.evolve({ filtering: !m.filtering });
        case "Select":
          return $.evolve({ selected: msg.ids });
        case "ConfirmDiscard":
          return m.saving ? m : $.evolve({ confirmingDiscard: msg.show });
        case "Open": {
          if (m.saving) return m;
          if (!msg.modal || msg.modal.kind === "editor")
            return $.evolve({
              modal: msg.modal,
              confirmingDiscard: false,
              error: "",
            });
          const incoming = msg.modal;
          const existing = m.ticketDrafts[ticketDraftKey(incoming)];
          const modal =
            existing &&
            incoming.source !== undefined &&
            incoming.generated !== undefined &&
            existing.modal.generated !== incoming.generated
              ? { ...existing.modal, regeneration: incoming.generated }
              : (existing?.modal ?? incoming);
          const next = hasTicketEdits(modal)
            ? editTicket(m, modal, m.snapshot)
            : clearTicket(m, modal);
          return $.evolve({
            ...next,
            modal,
            confirmingDiscard: false,
            error: "",
          }).run(persist(next));
        }
        case "Dismiss":
          return $.evolve({ notice: null });
        case "Offline":
          return $.evolve({ offline: true });
        case "Refresh":
          return $.evolve({
            now: msg.now,
            offline: false,
            ...(!m.saving &&
            !m.modal &&
            msg.snapshot.revision > m.snapshot.revision
              ? {
                  snapshot: msg.snapshot,
                  ...(checkRevision(msg.snapshot) !==
                    checkRevision(m.snapshot) && {
                    selected: [],
                    reviewNote: "",
                    reviewer: "",
                  }),
                }
              : {}),
          });
        case "Save":
          return m.saving
            ? m
            : $.evolve({
                saving: true,
                savingRuleKey:
                  msg.change.kind === "rule" ? ruleLocation(m).key : null,
                error: "",
              }).run(
                Save.make({
                  revision: m.snapshot.revision,
                  change:
                    msg.change.kind === "triage" ||
                    msg.change.kind === "report" ||
                    msg.change.kind === "conclusion"
                      ? { ...msg.change, actor: m.responder }
                      : msg.change,
                }),
              );
        case "Failed":
          return $.evolve({
            saving: false,
            savingRuleKey: null,
            error: msg.error,
            snapshot: msg.latest ?? m.snapshot,
            selected: msg.latest ? [] : m.selected,
          });
        case "Saved": {
          const { snapshot, change } = msg;
          if (isDiscussionChange(change)) {
            const commentDrafts = { ...m.commentDrafts };
            if (change.kind === "comment" || change.kind === "reply") {
              const key =
                change.kind === "reply"
                  ? "reply:" + change.thread
                  : change.target.kind + ":" + change.target.id;
              if (commentDrafts[key]?.trim() === change.text.trim()) {
                delete commentDrafts[key];
                if (change.kind === "reply")
                  delete commentDrafts["expanded:" + change.thread];
              }
              if (
                change.kind === "comment" &&
                change.target.kind === "incident"
              )
                delete commentDrafts["activity:" + change.target.id];
            }
            const saved = $.evolve({
              snapshot,
              commentDrafts,
              saving: false,
              savingRuleKey: null,
              error: "",
              notice: null,
            });
            if (
              change.kind === "comment" &&
              change.target.kind === "rule" &&
              m.path === "rule/" + change.target.id &&
              m.filters.fromComment
            ) {
              const filters = { ...m.filters };
              delete filters.fromComment;
              return saved
                .evolve({ filters })
                .run(RememberFilters.make({ path: m.path, filters }));
            }
            return saved;
          }
          if (change.kind === "pipelineCheck")
            return $.evolve({
              snapshot,
              checkerJson: "",
              saving: false,
              error: "",
              notice: {
                text: "Checker results imported. Release reports are unchanged.",
                ids: [],
                evidence: false,
              },
            });
          if (change.kind === "saveView" || change.kind === "removeView")
            return $.evolve({
              snapshot,
              pinName: null,
              saving: false,
              error: "",
              notice: null,
            });
          const ids =
            change.kind === "observe" || change.kind === "report"
              ? affected(m.snapshot.workspace, snapshot.workspace).map(
                  (i) => i.id,
                )
              : [];
          const text =
            change.kind === "conclusion"
              ? "Investigation conclusion saved."
              : change.kind === "pin"
                ? "Saved to the evidence trail."
                : change.kind === "unpin"
                  ? "Evidence removed."
                  : change.kind === "annotate"
                    ? "Interpretation saved."
                    : change.kind === "rule"
                      ? "Draft saved. Review the rule family before publication."
                      : change.kind === "review"
                        ? {
                            submit: "Submitted for review.",
                            changes: "Changes requested.",
                            publish: "Rule family published.",
                          }[change.action]
                        : change.kind === "implementation"
                          ? change.release
                            ? "Implementation recorded."
                            : "Implementation withdrawn."
                          : change.kind === "toggleRule"
                            ? "Demo detection updated."
                            : change.kind === "triage"
                              ? "Updated " +
                                change.ids.length +
                                " incident" +
                                (change.ids.length === 1 ? "" : "s") +
                                "."
                              : ids.length
                                ? change.kind === "report"
                                  ? "Incident created."
                                  : "Matching incidents updated."
                                : "Observation recorded. No incidents changed.";
          const showAll = change.kind === "report" && m.path === "inbox";
          let draftState: DraftState = m;
          if (change.kind === "conclusion") {
            const conclusionDrafts = { ...m.conclusionDrafts };
            delete conclusionDrafts[change.id];
            draftState = { ...draftState, conclusionDrafts };
          }
          const drafts = { ...m.drafts },
            draftBases = { ...m.draftBases };
          if (
            change.kind === "unpin" ||
            (change.kind === "annotate" && drafts[change.id] === change.note)
          ) {
            delete drafts[change.id];
            delete draftBases[change.id];
          } else if (
            change.kind === "annotate" &&
            drafts[change.id] !== undefined
          ) {
            draftBases[change.id] = change.note;
          }
          draftState = { ...draftState, drafts, draftBases };
          if (
            (change.kind === "triage" || change.kind === "report") &&
            m.modal &&
            m.modal.kind !== "editor"
          ) {
            const source = m.modal.source;
            draftState = clearTicket(draftState, m.modal);
            if (source !== undefined) {
              const handoffNotes = { ...draftState.handoffNotes };
              delete handoffNotes[source];
              const ids = (m.snapshot.workspace.pins ?? [])
                .filter((p) => p.incident === source)
                .map((p) => p.id);
              draftState = {
                ...draftState,
                handoffNotes,
                omittedPins: draftState.omittedPins.filter(
                  (id) => !ids.includes(id),
                ),
              };
            }
          }
          const step = $.evolve({
            ...draftState,
            releaseForm: null,
            reviewNote: "",
            reviewer: "",
            snapshot,
            now: Date.now(),
            notice: {
              text,
              ids,
              evidence:
                change.kind === "pin" &&
                m.path === "telemetry" &&
                (m.filters.incident ?? "") === change.finding.incident,
            },
            modal: null,
            saving: false,
            savingRuleKey: null,
            error: "",
            selected: [],
            ...(showAll ? { filters: {}, preview: ids[0] ?? null } : {}),
          }).run(persist(draftState));
          if (change.kind === "rule") {
            const edits = { ...m.ruleEdits };
            if (m.savingRuleKey) delete edits[m.savingRuleKey];
            const current = ruleLocation(m);
            if (!current.editing || current.key !== m.savingRuleKey)
              return step.evolve({ ruleEdits: edits });
            const target = {
              path: "rule/" + change.rule.id,
              filters: {
                days: m.filters.days ?? "30",
                ...(change.example ? { view: "review" } : {}),
              },
            };
            return step
              .evolve({ ...target, ruleEdits: edits, referenceRun: null })
              .run(RememberFilters.make({ ...target, top: true }));
          }
          return showAll
            ? step.run(RememberFilters.make({ path: "inbox", filters: {} }))
            : step;
        }
      }
    },
    subscriptions: ({ model }) => [
      ...(Object.keys(model.ruleEdits).length
        ? [
            Subscription.make(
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
            ),
          ]
        : []),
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
    ],
    view,
  })
  .pipe(
    Component.provide(
      Layer.mergeAll(
        frameCommands,
        saves,
        remember,
        revealRow,
        revealComment,
        rememberResponder,
        download,
        persistDrafts,
      ),
    ),
  );

const root = document.getElementById("root");
if (!root) throw Error("Missing root");
read()
  .then((snapshot) => {
    BrowserHost.mount(App, { snapshot }, root).pipe(
      Layer.provide(FrameBrowser.layer({ themeStorageKey })),
      Layer.launch,
      Effect.runFork,
    );
  })
  .catch((error) => {
    root.textContent = "Could not open Incident Workbench. " + errorText(error);
  });
