import { Html } from "effect/ui/html";
import { Component } from "effect/ui";
import { workflowCommand } from "./workflow-command.js";
import { Layer, Effect, Schema, Struct } from "effect";
import type { Transition as Change } from "./transition.js";
import { UiSchema } from "effect/ui";
import type { Child as ViewChild } from "./primitives.js";
import { AssistantAnswer } from "./assistant-answer.js";
import { localTable } from "./local-table.js";
import type { H } from "./primitives.js";

const maxQuestionLength = 2000;
function normalizedQuestion(draft: string) {
  const question = draft.trim();
  return question.length <= maxQuestionLength ? question : "";
}

const Turn = Schema.Struct({
  question: Schema.String,
  answer: AssistantAnswer,
});

function answerView<P>(
  h: H<P>,
  { question, answer }: typeof Turn.Type,
  turnIndex: number,
) {
  return h.article.class("wb-assistant-answer").children(
    h.h2.children(question),
    ...answer.text.map((text) => h.p.children(text)),
    ...answer.tables.flatMap((result, i) => [
      localTable(h, {
        key: `${turnIndex}-${i}`,
        caption: `Genie result ${i + 1}`,
        columns: result.columns,
        rows: result.rows,
      }),
      ...(result.truncated
        ? [h.p.children("Showing a partial query result.")]
        : []),
    ]),
    ...(!answer.text.length && !answer.tables.length
      ? [h.p.children("Genie returned no text or table for this turn.")]
      : []),
  );
}

interface Question<C> {
  readonly scope: C;
  readonly question: string;
  readonly continuation: string | null;
}

interface TurnWorkflow<C, Receipt, R> {
  readonly receipt: Schema.Codec<Receipt>;
  readonly submit: (input: Question<C>) => Effect.Effect<Receipt, string, R>;
  readonly resume: (
    receipt: Receipt,
  ) => Effect.Effect<typeof AssistantAnswer.Type, string, R>;
}

/** A conversation bound to the parent page's current, typed scope. */
export function make<C, R = never, Receipt = never>(
  options: {
    readonly scope: Schema.Codec<C>;
    readonly connect: (
      scope: C,
    ) => Effect.Effect<
      { readonly configured: boolean; readonly description?: string },
      string,
      R
    >;
    readonly suggestion: (scope: C) => string;
    readonly setup: string;
  } & (
    | {
        readonly ask: (
          input: Question<C>,
        ) => Effect.Effect<typeof AssistantAnswer.Type, string, R>;
        readonly turn?: never;
      }
    | {
        readonly turn: TurnWorkflow<NoInfer<C>, Receipt, R>;
        readonly ask?: never;
      }
  ),
) {
  const { scope, turn, ask: askOnce } = options;
  const receipt: Schema.Codec<Receipt> = turn?.receipt ?? Schema.Never;
  const active = { draft: Schema.String };
  const conversation = {
    ...active,
    description: Schema.String,
    turns: Schema.Array(Turn),
  };
  const asking = { ...conversation, question: Schema.String };
  const accepted = { ...asking, receipt };
  const Model = Schema.Union([
    Schema.TaggedStruct("Checking", active),
    Schema.TaggedStruct("ConnectionFailed", {
      ...active,
      error: Schema.String,
    }),
    Schema.TaggedStruct("Offline", { ...active, description: Schema.String }),
    Schema.TaggedStruct("Ready", { ...conversation, error: Schema.String }),
    Schema.TaggedStruct("Asking", asking),
    Schema.TaggedStruct("ReadingAnswer", accepted),
    Schema.TaggedStruct("AnswerReadFailed", {
      ...accepted,
      error: Schema.String,
    }),
  ]);
  const Message = UiSchema.TaggedEnum({
    Changed: { draft: Schema.String },
    Submit: {},
    RetryConnection: {},
    RetryAnswer: {},
    Reset: {},
    Connected: {
      configured: Schema.Boolean,
      description: Schema.String,
    },
    Accepted: { receipt },
    Answered: { answer: AssistantAnswer },
    Failed: { error: Schema.String },
  });
  type Model = typeof Model.Type;
  type Message = typeof Message.Type;
  const check = workflowCommand(
    "@dsiem/workbench-ui/Assistant/Connect",
    { scope },
    Schema.Union([Message.cases.Connected, Message.cases.Failed]),
    ({ scope }) =>
      options.connect(scope).pipe(
        Effect.match({
          onSuccess: ({ configured, description }) =>
            Message.Connected({
              configured,
              description: description ?? "",
            }),
          onFailure: (error) => Message.Failed({ error }),
        }),
      ),
  );
  const ask = workflowCommand(
    "@dsiem/workbench-ui/Assistant/Ask",
    {
      scope,
      question: Schema.String,
      continuation: Schema.NullOr(Schema.String),
    },
    Schema.Union([
      Message.cases.Accepted,
      Message.cases.Answered,
      Message.cases.Failed,
    ]),
    ({ ...input }) => {
      const onFailure = (error: string) => Message.Failed({ error });
      return turn
        ? turn.submit(input).pipe(
            Effect.match({
              onSuccess: (receipt) => Message.Accepted({ receipt }),
              onFailure,
            }),
          )
        : askOnce(input).pipe(
            Effect.match({
              onSuccess: (answer) => Message.Answered({ answer }),
              onFailure,
            }),
          );
    },
  );

  const readAnswer =
    turn &&
    workflowCommand(
      "@dsiem/workbench-ui/Assistant/ReadAnswer",
      { receipt },
      Schema.Union([Message.cases.Answered, Message.cases.Failed]),
      ({ receipt }) =>
        turn.resume(receipt).pipe(
          Effect.match({
            onSuccess: (answer) => Message.Answered({ answer }),
            onFailure: (error) => Message.Failed({ error }),
          }),
        ),
    );

  const commands = Layer.mergeAll(
    check.layer,
    ask.layer,
    readAnswer?.layer ?? Layer.empty,
  );
  type Result = Change<Model, Message, Layer.Success<typeof commands>>;

  const ready = (
    model: Pick<Extract<Model, { _tag: "Ready" }>, "description" | "turns">,
    draft: string,
    error: string,
    turns = model.turns,
  ): Model => ({
    _tag: "Ready",
    description: model.description,
    turns,
    draft,
    error,
  });

  const checking = (scope: C, draft: string): Result => ({
    model: { _tag: "Checking", draft },
    commands: [check.make({ scope })],
  });

  function update(model: Model, message: Message, scope: C): Result {
    switch (message._tag) {
      case "Changed":
        return {
          model:
            model._tag === "Asking" ||
            model._tag === "ReadingAnswer" ||
            model._tag === "AnswerReadFailed"
              ? model
              : { ...model, draft: message.draft },
        };
      case "RetryConnection":
        return model._tag === "ConnectionFailed"
          ? checking(scope, model.draft)
          : { model };
      case "Connected": {
        if (model._tag !== "Checking") return { model };
        const verified = { ...model, description: message.description };
        return {
          model: message.configured
            ? { ...verified, _tag: "Ready", turns: [], error: "" }
            : { ...verified, _tag: "Offline" },
        };
      }
      case "Reset":
        return {
          model:
            model._tag === "Ready" || model._tag === "AnswerReadFailed"
              ? ready(model, options.suggestion(scope), "", [])
              : model,
        };
      case "Submit": {
        if (model._tag !== "Ready") return { model };
        const question = normalizedQuestion(model.draft);
        if (!question) return { model };
        const { draft, description, turns } = model;
        return {
          model: {
            _tag: "Asking",
            draft,
            description,
            turns,
            question,
          },
          commands: [
            ask.make({
              scope,
              question,
              continuation: turns.at(-1)?.answer.continuation ?? null,
            }),
          ],
        };
      }
      case "Accepted":
        return model._tag === "Asking" && readAnswer
          ? {
              model: {
                ...model,
                _tag: "ReadingAnswer",
                receipt: message.receipt,
              },
              commands: [
                readAnswer.make({
                  receipt: message.receipt,
                }),
              ],
            }
          : { model };
      case "RetryAnswer": {
        if (model._tag !== "AnswerReadFailed" || !readAnswer) return { model };
        const accepted = Struct.omit(model, ["error"]);
        return {
          model: { ...accepted, _tag: "ReadingAnswer" },
          commands: [readAnswer.make({ receipt: model.receipt })],
        };
      }
      case "Answered":
        return model._tag === "Asking" || model._tag === "ReadingAnswer"
          ? {
              model: ready(model, "", "", [
                ...model.turns,
                { question: model.question, answer: message.answer },
              ]),
            }
          : { model };
      case "Failed":
        switch (model._tag) {
          case "Checking":
            return {
              model: {
                ...model,
                _tag: "ConnectionFailed",
                error: message.error,
              },
            };
          case "Asking":
            return { model: ready(model, model.draft, message.error) };
          case "ReadingAnswer":
            return {
              model: {
                ...model,
                _tag: "AnswerReadFailed",
                error: message.error,
              },
            };
          default:
            return { model };
        }
    }
  }

  function view(model: Model, h: H<Message>): readonly ViewChild<Message>[] {
    const pending = model._tag === "Asking" || model._tag === "ReadingAnswer";
    const failedRead = model._tag === "AnswerReadFailed";
    const turns = "turns" in model ? model.turns : [];
    const questionLabel = turns.length ? "Follow-up question" : "Question";
    return [
      ...("description" in model && model.description
        ? [h.p.children(model.description)]
        : []),
      ...(model._tag === "Offline"
        ? [h.p.attr("role", "status").children(options.setup)]
        : []),
      ...turns.map((turn, index) => answerView(h, turn, index)),
      h.form
        .on("submit", Message.Submit(), { preventDefault: true })
        .class("wb-assistant-form")
        .children(
          h.label.children(
            questionLabel,
            h.textarea
              .class("wb-input")
              .attr("aria-label", questionLabel)
              .attr("rows", "3")
              .attr("maxlength", String(maxQuestionLength))
              .value(model.draft)
              .disabled(pending || failedRead)
              .on("input", ({ value: draft }) => Message.Changed({ draft })),
          ),
          h.button
            .class("wb-btn wb-btn-primary")
            .attr("type", "submit")
            .disabled(
              model._tag !== "Ready" || !normalizedQuestion(model.draft),
            )
            .children("Send to Genie"),
          ...(failedRead
            ? [
                h.button
                  .class("wb-btn")
                  .attr("type", "button")
                  .on("click", Message.RetryAnswer())
                  .children("Retry answer"),
              ]
            : []),
          ...(turns.length || failedRead
            ? [
                h.button
                  .class("wb-btn")
                  .attr("type", "button")
                  .disabled(pending)
                  .on("click", Message.Reset())
                  .children("New conversation"),
              ]
            : []),
        ),
      ...(pending
        ? [h.p.attr("role", "status").children("Waiting for Genie…")]
        : []),
      ...("error" in model && model.error
        ? [h.p.attr("role", "alert").children(model.error)]
        : []),
      ...(model._tag === "ConnectionFailed"
        ? [
            h.button
              .class("wb-btn")
              .attr("type", "button")
              .on("click", Message.RetryConnection())
              .children("Retry connection"),
          ]
        : []),
    ];
  }
  const Props = Schema.Struct({ scope });
  const Conversation = Html.component({
    name: "ReportAssistantConversation",
    restore: false,
    props: Props,
    model: Model,
    message: Message,
  }).make({
    init: ($) => {
      const result = checking($.props.scope, options.suggestion($.props.scope));
      return $.set(result.model).run(...(result.commands ?? []));
    },
    update: ($, message) => {
      const result = update($.model, message, $.props.scope);
      return $.set(result.model).run(...(result.commands ?? []));
    },
    view: (h, model) =>
      h.section.class("wb-assistant").children(view(model, h)),
  });

  const Assistant = Html.component({
    name: "ReportAssistant",
    restore: false,
    props: Props,
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: ($) => $.model,
    view: (h) => Conversation(h, { props: h.props }),
  });
  return Component.provide(Assistant, {
    key: ({ scope }) => scope,
    layer: () => commands,
  });
}
