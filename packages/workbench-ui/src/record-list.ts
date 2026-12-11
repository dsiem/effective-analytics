import { Effect, Schema, Stream } from "effect";
import { Subscription, UiSchema } from "effect/ui";

export interface RecordPage<Row> {
  readonly rows: readonly Row[];
  readonly hasMoreMatches: boolean;
}

type Source<Row, Query, E, R> =
  | {
      readonly load: (query: Query) => Effect.Effect<readonly Row[], E, R>;
      readonly pages?: never;
    }
  | {
      readonly pages: (query: Query) => Stream.Stream<RecordPage<Row>, E, R>;
      readonly load?: never;
    };

/** Supply a single load, or stream preview pages whose final hasMoreMatches describes matching rows beyond the preview. */
export function recordList<Row, Query, E, R = never>(
  options: Source<Row, Query, E, R> & {
    readonly name: string;
    readonly row: Schema.Codec<Row>;
    readonly query: Schema.Codec<Query>;
    readonly error: Schema.Codec<E>;
  },
) {
  const rows = Schema.Array(options.row);
  const Preview = UiSchema.TaggedEnum({
    Idle: {},
    Loading: { query: options.query, rows },
    Ready: { rows, hasMoreMatches: Schema.Boolean },
    Failed: { rows, error: options.error },
  });
  const Model = Schema.Struct({ preview: Preview, loadGeneration: Schema.Int });
  type State = typeof Model.Type;
  const messageFields = {
    RecordBatch: { generation: Schema.Int, rows },
    RecordsFinished: {
      generation: Schema.Int,
      result: Schema.Union([
        Schema.TaggedStruct("Complete", { hasMoreMatches: Schema.Boolean }),
        Schema.TaggedStruct("Failed", { error: options.error }),
      ]),
    },
  };
  const Message = UiSchema.TaggedEnum(messageFields);
  type Message = typeof Message.Type;
  const { load: read, pages } = options;
  function subscriptions({ preview, loadGeneration: generation }: State) {
    if (preview._tag !== "Loading") return [];
    const query = preview.query;
    return [
      Subscription.make(
        `@effective-analytics/workbench-ui/RecordList/${options.name}/Records`,
        generation,
        () =>
          Stream.suspend(() => {
            let hasMoreMatches = false;
            const batches = pages
              ? pages(query)
              : Stream.fromEffect(read(query)).pipe(
                  Stream.map((rows) => ({ rows, hasMoreMatches: false })),
                );
            return batches.pipe(
              Stream.scoped,
              Stream.map((page) => {
                hasMoreMatches = page.hasMoreMatches;
                return Message.RecordBatch({ generation, rows: page.rows });
              }),
              Stream.concat(
                Stream.suspend(() =>
                  Stream.succeed(
                    Message.RecordsFinished({
                      generation,
                      result: { _tag: "Complete", hasMoreMatches },
                    }),
                  ),
                ),
              ),
              Stream.catch((error) =>
                Stream.succeed(
                  Message.RecordsFinished({
                    generation,
                    result: { _tag: "Failed", error },
                  }),
                ),
              ),
            );
          }),
      ),
    ];
  }
  function update(model: State, message: Message): State {
    const { preview } = model;
    if (
      preview._tag !== "Loading" ||
      model.loadGeneration !== message.generation
    )
      return model;
    if (message._tag === "RecordBatch")
      return {
        ...model,
        preview: Preview.Loading({
          query: preview.query,
          rows: [...preview.rows, ...message.rows],
        }),
      };
    return {
      ...model,
      preview:
        message.result._tag === "Complete"
          ? Preview.Ready({
              rows: preview.rows,
              hasMoreMatches: message.result.hasMoreMatches,
            })
          : Preview.Failed({ rows: preview.rows, error: message.result.error }),
    };
  }
  function load(model: State, query: Query): State {
    return {
      preview: Preview.Loading({ query, rows: [] }),
      loadGeneration: model.loadGeneration + 1,
    };
  }
  return {
    Model,
    messageFields,
    Message,
    subscriptions,
    update,
    init: (): State => ({ preview: Preview.Idle(), loadGeneration: 0 }),
    load,
  };
}
