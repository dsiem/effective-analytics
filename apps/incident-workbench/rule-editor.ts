import { Result } from "effect";
import { panelHeader, title as pageTitle } from "@dsiem/workbench-ui";
import { searchSelect } from "./search-picker";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import {
  describe,
  resolutions,
  severities,
  versions,
  type Rule,
  type Workspace,
} from "./domain";
import { field, menuField } from "./ui";
import { exampleEditor } from "./rule-example-editor";
import { prepareRule, type SaveRule, type RuleDraft } from "./editor-drafts";
import { editorFields } from "./editor-fields";

export function ruleEditor<M>(
  h: Html.H<M>,
  draft: RuleDraft,
  workspace: Workspace,
  actions: {
    saving: boolean;
    checking: boolean;
    stale: boolean;
    results: View.Content<M> | null;
    preview: (rule: Rule) => M;
    change: (draft: RuleDraft) => M;
    close: M;
    save: (change: SaveRule) => M;
  },
): View.Content<M> {
  const { input, select } = editorFields(h);
  const { stored, parent, change } = prepareRule(draft, workspace);
  const parentLabel = "Parent rule";
  const { example, ...withoutExample } = draft;
  const problem = Result.isFailure(change) ? change.failure : undefined;
  const ready =
    Result.isSuccess(change) && !actions.saving && !actions.stale
      ? change.success
      : undefined;
  const save = ready && actions.save(ready);
  const test = ready?.rule.referenceSql
    ? actions.preview(ready.rule)
    : undefined;
  const history = versions(workspace, draft.id || draft.parentId || "");
  const published = history.findLast((version) => version.published);
  const deployed = published?.rules.find((rule) => rule.id === draft.id);
  const draftVersion = (history.at(-1)?.number ?? 0) + 1;
  const section = (title: string, controls: View.Children<M, never>) =>
    h.section
      .class("wb-card")
      .children(
        panelHeader(h, { title }),
        h.div.class("iw-rule-editor-fields").children(controls),
      );
  const definition = section("Event", [
    field(
      h,
      "Description",
      h.textarea
        .class("wb-input")
        .attr("rows", "3")
        .attr(
          "placeholder",
          "What happens, on which device, and in what order or time window?",
        )
        .value(draft.description)
        .on("input", (e) => actions.change({ ...draft, description: e.value })),
    ),
    input("Rule name (defaults to the first line)", draft.name, (name) =>
      actions.change({ ...draft, name }),
    ),
    draft.id
      ? h.p
          .class("wb-caption")
          .children(
            draft.parentId
              ? "Parent rule · " + (parent?.name ?? "Unavailable")
              : "Root rule",
          )
      : menuField(
          h,
          parentLabel,
          searchSelect(
            h,
            parentLabel,
            draft.parentId ?? "",
            [
              ["", "None (root rule)"],
              ...workspace.rules.map((rule) => [rule.id, rule.name] as const),
            ],
            (id) => actions.change({ ...draft, parentId: id || null }),
            { search: "rules" },
          ),
        ),
  ]);
  const reference = section("Reference SQL (optional)", [
    example &&
      h.p
        .class("wb-caption")
        .children(
          "Test draft uses current submissions. Save the draft to replay labeled observations in Review.",
        ),
    h.textarea
      .class("wb-input")
      .attr("aria-label", "Reference SQL")
      .attr("rows", "10")
      .attr("spellcheck", "false")
      .attr(
        "placeholder",
        "SELECT id FROM observations\nWHERE metric = 'CPU' AND value > 90",
      )
      .class("iw-rule-editor-sql")
      .value(draft.referenceSql)
      .on("input", (e) => actions.change({ ...draft, referenceSql: e.value })),
    stored?.condition &&
      (draft.referenceSql.trim()
        ? h.details
            .class("wb-caption")
            .children(
              h.summary.children("Fixed demo condition"),
              h.p.children(describe(stored.condition)),
            )
        : h.p
            .class("wb-caption")
            .children(
              "Saving without reference SQL removes the demo condition from this draft.",
            )),
    actions.results &&
      h.section
        .class("iw-rule-editor-result")
        .attr("aria-label", "Draft check results")
        .children(actions.results),
  ]);
  const policy = section("Incident policy", [
    select("Severity", severities, draft.severity, (severity) =>
      actions.change({ ...draft, severity }),
    ),
    select(
      "Automatic resolution",
      ["", ...resolutions] as const,
      draft.autoResolve ?? "",
      (value) => actions.change({ ...draft, autoResolve: value || null }),
      (value) => value || "Leave open for triage",
    ),
    h.details
      .class("wb-caption")
      .children(
        h.summary.children("Which rule sets severity and resolution?"),
        h.p.children(
          "A matching child takes precedence over its parent. Among matching leaves, the highest severity wins. Ties go to the deepest rule, then the first rule ID in ascending order.",
        ),
        h.p.children(
          "Later evidence preserves a manually chosen status. It can raise a manually chosen severity.",
        ),
      ),
  ]);
  const liveContext = !published
    ? "No version has been published for this family."
    : !deployed
      ? `Family v${published.number} is published. This rule is new to the family.`
      : deployed.condition
        ? `Published v${published.number} · Demo detection ${stored?.enabled ? "enabled" : "paused"}`
        : `Published v${published.number}`;
  return h.section.class("iw-rule-editor").children(
    pageTitle(h, stored?.name ?? "New rule", liveContext),
    h.div.class("iw-rule-editor-bar").children(
      h.span.class("iw-rule-editor-version").children(`Draft v${draftVersion}`),
      h.p
        .class("wb-caption")
        .attr("role", "status")
        .children(problem ?? "Each save creates a draft for the whole family."),
      h.div.class("iw-rule-editor-actions").children(
        button(h, {
          label: "Cancel",
          onClick: actions.close,
          disabled: actions.saving,
        }),

        button(h, {
          label: "Test draft",
          ...(test === undefined ? {} : { onClick: test }),
          busy: actions.checking,
          disabled: test === undefined,
        }),
        button(h, {
          label: "Save draft",
          variant: "primary",
          ...(save === undefined ? {} : { onClick: save }),
          busy: actions.saving,
          disabled: save === undefined,
        }),
      ),
    ),
    actions.stale &&
      h.p
        .class("iw-error", "iw-rule-editor-feedback")
        .attr("role", "alert")
        .children(
          "The rule family changed while this editor was open. Copy any edits you want to keep, then cancel and reopen the editor.",
        ),
    h.div.class("iw-rule-editor-grid").children(definition, policy),
    example &&
      section(
        "Investigation example",
        exampleEditor(
          h,
          example.input,
          example.offset,
          (input, offset) =>
            actions.change({ ...draft, example: { input, offset } }),
          actions.change(withoutExample),
        ),
      ),
    reference,
  );
}
