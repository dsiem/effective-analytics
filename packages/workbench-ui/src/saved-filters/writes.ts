import { workflowCommand } from "../workflow-command.js";
import { Layer, Effect, Schema } from "effect";
import type { Transition as Change } from "../transition.js";
import { UiSchema } from "effect/ui";
import { savedFilterSchemas } from "@effective-analytics/workbench-core/contracts";
import { makeEditor, maxTitleLength } from "./editor.js";

import type { Operations } from "./client.js";

/** Own a versioned draft, pin requests, and deletion confirmation. */
export function makeWrites<
  F,
  I,
  E,
  R = never,
  const Name extends string = string,
>(
  options: Omit<Operations<F, E, R>, "list"> & {
    readonly name: Name;
    readonly filters: Schema.Codec<F>;
    readonly error: Schema.Codec<E>;
    readonly newDraft: {
      readonly input: Schema.Codec<I>;
      readonly filters: (input: I) => Effect.Effect<F, E, R>;
    };
  },
) {
  const { SavedFilter: Row } = savedFilterSchemas(options.filters);
  const Error = Schema.NullOr(options.error);
  const editor = makeEditor(options.filters, Error, null);
  const generation = Schema.Natural;
  const Panel = Schema.Union([
    Schema.TaggedStruct("Browse", { error: Error }),
    Schema.TaggedStruct("Preparing", {
      sourceId: editor.Model.fields.sourceId,
    }),
    Schema.TaggedStruct("Editor", { editor: editor.Model }),
    Schema.TaggedStruct("Pinning", {}),
    Schema.TaggedStruct("Delete", {
      row: Row,
      busy: Schema.Boolean,
      error: Error,
    }),
  ]);
  const Model = Schema.Struct({ generation, panel: Panel });
  const Action = Schema.Union([
    Schema.TaggedStruct("Save", { draft: editor.Draft }),
    Schema.TaggedStruct("Pin", { row: Row }),
    Schema.TaggedStruct("Delete", { row: Row }),
  ]);
  const messageFields = {
    New: { input: options.newDraft.input },
    Copy: {},
    CopyFilter: { row: Row },
    DraftPrepared: { generation, draft: editor.Draft },
    Edit: { row: Row },
    SetVisibility: { visibility: Row.fields.visibility },
    Change: { field: Schema.Literals(["body", "title"]), value: Schema.String },
    Cancel: {},
    Save: {},
    Pin: { row: Row },
    Delete: { row: Row },
    Confirm: {},
    Saved: { generation, row: Row },
    Pinned: { generation, pinned: Schema.Boolean },
    Deleted: { generation, id: Row.fields.id },
    WriteFailed: { generation, error: options.error },
  };
  const Message = UiSchema.TaggedEnum(messageFields);
  type Model = typeof Model.Type;
  type Message = typeof Message.Type;
  type Panel = typeof Panel.Type;
  type Action = typeof Action.Type;
  type Out =
    | { readonly _tag: "Saved"; readonly row: typeof Row.Type }
    | { readonly _tag: "Pinned"; readonly pinned: boolean }
    | { readonly _tag: "Deleted"; readonly id: string }
    | { readonly _tag: "WriteFailed"; readonly action: Action["_tag"] };

  const prepare = workflowCommand(
    `@effective-analytics/workbench-ui/SavedFilters/${options.name}/PrepareDraft`,
    { input: options.newDraft.input, generation },
    Schema.Union([Message.cases.DraftPrepared, Message.cases.WriteFailed]),
    ({ input, generation }) =>
      options.newDraft.filters(input).pipe(
        Effect.match({
          onSuccess: (filters) =>
            Message.DraftPrepared({
              generation,
              draft: editor.create(crypto.randomUUID(), filters).draft,
            }),
          onFailure: (error) => Message.WriteFailed({ generation, error }),
        }),
      ),
  );
  const copy = workflowCommand(
    `@effective-analytics/workbench-ui/SavedFilters/${options.name}/CopyDraft`,
    {
      title: Schema.String,
      body: Schema.String,
      filters: options.filters,
      generation,
    },
    Message.cases.DraftPrepared,
    ({ title, body, filters, generation }) =>
      Effect.sync(() =>
        Message.DraftPrepared({
          generation,
          draft: {
            title,
            body,
            filters,
            id: crypto.randomUUID(),
            visibility: "private",
            version: null,
          },
        }),
      ),
  );
  const write = workflowCommand(
    `@effective-analytics/workbench-ui/SavedFilters/${options.name}/Write`,
    { action: Action, generation },
    Schema.Union([
      Message.cases.Saved,
      Message.cases.Pinned,
      Message.cases.Deleted,
      Message.cases.WriteFailed,
    ]),
    ({ action, generation }) => {
      const denied = (error: E) => Message.WriteFailed({ generation, error });
      switch (action._tag) {
        case "Save":
          return options
            .save({ ...action.draft, title: action.draft.title.trim() })
            .pipe(
              Effect.match({
                onSuccess: (row) => Message.Saved({ generation, row }),
                onFailure: denied,
              }),
            );
        case "Pin": {
          const { id, version, pinned } = action.row;
          return options.pin({ id, version, pinned: !pinned }).pipe(
            Effect.match({
              onSuccess: () => Message.Pinned({ generation, pinned: !pinned }),
              onFailure: denied,
            }),
          );
        }
        case "Delete": {
          const { id, version } = action.row;
          return options.remove({ id, version }).pipe(
            Effect.match({
              onSuccess: () => Message.Deleted({ generation, id }),
              onFailure: denied,
            }),
          );
        }
      }
    },
  );

  const layer = Layer.mergeAll(prepare.layer, copy.layer, write.layer);
  type Transition = Change<Model, Message, Layer.Success<typeof layer>, Out>;

  const browse = (error: E | null = null): Panel => ({ _tag: "Browse", error });
  const init = (): Model => ({ generation: 0, panel: browse() });

  function update(model: Model, message: Message): Transition {
    const { panel } = model;
    const nextGeneration = model.generation + 1;
    const copyDraft = (
      { id, body, filters }: typeof editor.Draft.Type,
      title: string,
    ): Transition => ({
      model: {
        generation: nextGeneration,
        panel: { _tag: "Preparing", sourceId: id },
      },
      commands: [
        copy.make({ title, body, filters, generation: nextGeneration }),
      ],
    });
    const run = (action: Action, next: Panel): Transition => ({
      model: { generation: nextGeneration, panel: next },
      commands: [write.make({ action, generation: nextGeneration })],
    });
    const settled = (next: Panel, outMessage: Out): Transition => ({
      model: { ...model, panel: next },
      outMessage,
    });
    if ("generation" in message && message.generation !== model.generation)
      return { model };
    switch (message._tag) {
      case "New":
        return panel._tag === "Browse"
          ? {
              model: {
                generation: nextGeneration,
                panel: { _tag: "Preparing", sourceId: null },
              },
              commands: [
                prepare.make({
                  input: message.input,
                  generation: nextGeneration,
                }),
              ],
            }
          : { model };
      case "CopyFilter":
        return panel._tag === "Browse"
          ? copyDraft(
              message.row,
              ("Copy of " + message.row.title)
                .slice(0, maxTitleLength)
                .replace(/[\uD800-\uDBFF]$/, ""),
            )
          : { model };
      case "Copy":
        return panel._tag === "Editor" &&
          !panel.editor.saving &&
          panel.editor.error !== null &&
          panel.editor.draft.version !== null
          ? copyDraft(panel.editor.draft, panel.editor.draft.title)
          : { model };
      case "DraftPrepared":
        return panel._tag === "Preparing"
          ? {
              model: {
                ...model,
                panel: {
                  _tag: "Editor",
                  editor: editor.edit(message.draft, panel.sourceId),
                },
              },
            }
          : { model };
      case "Edit":
        return panel._tag === "Browse" && message.row.is_owner
          ? {
              model: {
                ...model,
                panel: { _tag: "Editor", editor: editor.edit(message.row) },
              },
            }
          : { model };
      case "SetVisibility": {
        if (panel._tag !== "Editor" || panel.editor.saving) return { model };
        const draft = { ...panel.editor.draft, visibility: message.visibility };
        return {
          model: {
            ...model,
            panel: { ...panel, editor: { ...panel.editor, draft } },
          },
        };
      }
      case "Change":
        return panel._tag === "Editor" && !panel.editor.saving
          ? {
              model: {
                ...model,
                panel: {
                  ...panel,
                  editor: editor.change(
                    panel.editor,
                    message.field,
                    message.value,
                  ),
                },
              },
            }
          : { model };
      case "Cancel":
        return (panel._tag === "Editor" && !panel.editor.saving) ||
          (panel._tag === "Delete" && !panel.busy)
          ? { model: { ...model, panel: browse() } }
          : { model };
      case "Save": {
        const pending = panel._tag === "Editor" && editor.submit(panel.editor);
        return pending
          ? run(
              { _tag: "Save", draft: pending.draft },
              { _tag: "Editor", editor: pending },
            )
          : { model };
      }
      case "Pin":
        return panel._tag === "Browse" && message.row.is_owner
          ? run({ _tag: "Pin", row: message.row }, { _tag: "Pinning" })
          : { model };
      case "Delete":
        return panel._tag === "Browse" && message.row.is_owner
          ? {
              model: {
                ...model,
                panel: {
                  _tag: "Delete",
                  row: message.row,
                  busy: false,
                  error: null,
                },
              },
            }
          : { model };
      case "Confirm":
        return panel._tag === "Delete" && !panel.busy
          ? run(
              { _tag: "Delete", row: panel.row },
              { ...panel, busy: true, error: null },
            )
          : { model };
      case "Saved":
        return panel._tag === "Editor" && panel.editor.saving
          ? settled(browse(), { _tag: "Saved", row: message.row })
          : { model };
      case "Pinned":
        return panel._tag === "Pinning"
          ? settled(browse(), { _tag: "Pinned", pinned: message.pinned })
          : { model };
      case "Deleted":
        return panel._tag === "Delete" && panel.busy
          ? settled(browse(), { _tag: "Deleted", id: message.id })
          : { model };
      case "WriteFailed":
        if (panel._tag === "Editor" && panel.editor.saving)
          return settled(
            { ...panel, editor: editor.reject(panel.editor, message.error) },
            { _tag: "WriteFailed", action: "Save" },
          );
        if (panel._tag === "Delete" && panel.busy)
          return settled(
            { ...panel, busy: false, error: message.error },
            { _tag: "WriteFailed", action: "Delete" },
          );
        if (panel._tag === "Pinning")
          return settled(browse(message.error), {
            _tag: "WriteFailed",
            action: "Pin",
          });
        return panel._tag === "Preparing"
          ? { model: { ...model, panel: browse(message.error) } }
          : { model };
    }
  }
  return {
    layer,
    Model,
    Message,
    messageFields,
    init,
    update,
  };
}
