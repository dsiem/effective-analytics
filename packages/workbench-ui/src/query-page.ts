import { Command, Component, Query, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Cause, Effect, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import type { Child, H } from "./primitives.js";

interface Report<A, R> {
  readonly name: string;
  readonly result: Schema.Codec<A>;
  readonly load: Effect.Effect<A, string, R>;
  readonly heading: <M>(h: H<M>) => readonly Child<M>[];
  readonly content: <M>(h: H<M>, result: A) => readonly Child<M>[];
}

export function make<A, R>(
  options: Report<A, R>,
): Component.Component<
  string,
  {},
  null,
  { readonly _tag: "Retry" },
  never,
  R,
  Html.Elements
> {
  const prefix = `@dsiem/workbench-ui/QueryPage/${options.name}` as const;
  class ReportData extends Query.Service<ReportData>()(`${prefix}/Report`, {
    args: {},
    staleTime: "0 seconds",
    success: options.result,
    error: Schema.String,
  }) {}
  const Message = UiSchema.TaggedEnum({ Retry: {} });
  const retry = Command.make(`${prefix}/Retry`, {}, () =>
    ReportData.invalidate({}).pipe(Effect.as(Component.noop)),
  );
  return Html.component({
    name: options.name + "Page",
    model: Schema.Null,
    message: Message,
    queries: { report: { query: ReportData, args: () => ({}) } },
  })
    .make({
      init: () => null,
      update: { Retry: ($) => $.run(retry.make()) },
      view: (h) =>
        h.main.children(
          options.heading(h),
          AsyncResult.match(h.queries.report, {
            onInitial: () =>
              h.p.attr("role", "status").children("Loading report…"),
            onFailure: ({ cause }) =>
              h.div.children(
                h.p
                  .attr("role", "alert")
                  .children(
                    Option.getOrElse(
                      Cause.findErrorOption(cause),
                      () => "Report unavailable",
                    ),
                  ),
                h.button
                  .class("wb-btn")
                  .attr("type", "button")
                  .on("click", Message.Retry())
                  .children("Try again"),
              ),
            onSuccess: ({ value }) =>
              h.div.class("wb-contents").children(options.content(h, value)),
          }),
        ),
    })
    .pipe(
      Component.provide(
        ReportData.toLayer(
          Effect.map(
            Effect.context<R>(),
            (context) => () => Effect.provideContext(options.load, context),
          ),
        ),
      ),
    );
}
