import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import type { Html } from "effect/ui/html";
import {
  queryFailure,
  type Cancelled,
} from "@effective-analytics/workbench-ui/query-progress";

export function readView<M, A, Loading, Content>(
  h: Html.H<M>,
  result: AsyncResult.AsyncResult<
    A,
    string | typeof Cancelled.Type | { readonly _tag: "Forbidden" }
  >,
  options: {
    label: string;
    retry: M;
    loading: () => Loading;
    show: (value: A, waiting: boolean, cancelled: boolean) => Content;
    forbidden?: string;
  },
) {
  const { label, retry, loading, show } = options;
  const again = () =>
    h.button.class("wb-btn").on("click", retry).children("Try again");
  const failure = (reason: string) =>
    h.div
      .attr("role", "alert")
      .children(queryFailure(h, label, reason, retry), reason, " ", again());
  return AsyncResult.matchWithError(result, {
    onInitial: loading,
    onError: (reason, { waiting, previousSuccess }) => {
      if (typeof reason === "string")
        return waiting ? loading() : failure(reason);
      if (reason._tag === "Forbidden")
        return h.p
          .attr("role", "status")
          .children(options.forbidden ?? "Access denied.");
      if (Option.isSome(previousSuccess))
        return show(previousSuccess.value.value, waiting, true);
      return waiting
        ? loading()
        : h.div
            .class("summary")
            .children(
              h.p.attr("role", "status").children("Query cancelled."),
              again(),
            );
    },
    onDefect: (_, { waiting }) =>
      waiting
        ? loading()
        : failure("Could not load " + label.toLowerCase() + "."),
    onSuccess: ({ value, waiting }) => show(value, waiting, false),
  });
}
