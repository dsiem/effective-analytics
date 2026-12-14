import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  randomUUID,
} from "node:crypto";
import {
  Cache,
  Context,
  Duration,
  Effect,
  Option,
  Redacted,
  Schema,
} from "effect";
import type { SqlClient } from "effect/sql/SqlClient";
import { unavailable } from "./errors.js";
import type { Lakebase } from "./lakebase.js";
import { makePending, makeQueryCache, queryCacheTTL } from "./query-cache.js";
import { persistentOwner } from "./workspace.js";

export interface LakebaseQueryCacheOptions<I, A> {
  /** Stable, unique app/source/report and codec revision. */
  readonly namespace: string;
  readonly secret: Redacted.Redacted<string>;
  readonly input: Schema.Codec<I, unknown>;
  readonly success: Schema.Codec<A, unknown>;
  readonly timeToLive: Duration.Input;
  readonly capacity: number;
}

const failure = () => unavailable("lakebase", "Report cache unavailable.");

const canonical = (value: Schema.Json): string => {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  return (
    "{" +
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => JSON.stringify(k) + ":" + canonical(v))
      .join(",") +
    "}"
  );
};

// Authenticate the partition and claim too. Moving a valid ciphertext to a
// different viewer, request or generation must never return that viewer's rows.
const envelope = (key: Buffer) => ({
  seal: (id: string, value: string) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(id));
    const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
  },
  open: (id: string, value: string) => {
    const data = Buffer.from(value, "base64");
    const cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
    cipher.setAAD(Buffer.from(id));
    cipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([
      cipher.update(data.subarray(28)),
      cipher.final(),
    ]).toString("utf8");
  },
});

interface Entry {
  readonly claim: string;
  readonly payload: string | null;
  readonly expired: boolean;
}

const store = (
  db: typeof Lakebase.Service,
  namespace: string,
  ttl: number,
  capacity: number,
) => {
  const run = <A, E>(op: (sql: SqlClient) => Effect.Effect<A, E>) =>
    db
      .use((sql) =>
        op(sql).pipe(
          Effect.updateContext<never, never>(
            Context.omit(sql.transactionService),
          ),
        ),
      )
      .pipe(Effect.mapError(failure));
  return {
    read: (key: string) =>
      run((sql) =>
        sql<Entry>`
          SELECT claim, payload, expires_at <= clock_timestamp() AS expired
          FROM public.effective_query_cache
          WHERE namespace = ${namespace} AND cache_key = ${key}
        `.pipe(Effect.map((rows) => rows[0])),
      ),
    // Compare the observed generation so two concurrent refreshes cannot
    // replace each other's work, even if the first finishes during the race.
    claim: (key: string, claim: string, previous: string | null) =>
      run((sql) =>
        sql`
          INSERT INTO public.effective_query_cache AS c (namespace, cache_key, claim, expires_at)
          VALUES (${namespace}, ${key}, ${claim}, clock_timestamp() + interval '120 seconds')
          ON CONFLICT (namespace, cache_key) DO UPDATE
          SET claim = EXCLUDED.claim, expires_at = EXCLUDED.expires_at, payload = NULL
          WHERE c.claim = ${previous} AND (c.payload IS NOT NULL OR c.expires_at <= clock_timestamp())
          RETURNING claim
        `.pipe(Effect.map((rows) => rows.length === 1)),
      ),
    publish: (key: string, claim: string, payload: string) =>
      run((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            // Serialize only publication/eviction within one report. No connection
            // or transaction is held while a query runs or a replica waits.
            yield* sql`SELECT pg_advisory_xact_lock(hashtextextended(${namespace}, 0))`;
            const updated = yield* sql`
              UPDATE public.effective_query_cache
              SET payload = ${payload}, expires_at = clock_timestamp() + ${ttl} * interval '1 millisecond'
              WHERE namespace = ${namespace} AND cache_key = ${key} AND claim = ${claim}
                AND expires_at > clock_timestamp()
              RETURNING claim`;
            if (!updated.length) return;
            yield* sql`
              DELETE FROM public.effective_query_cache
              WHERE expires_at <= statement_timestamp() OR (namespace = ${namespace} AND claim IN (
                SELECT claim FROM public.effective_query_cache
                WHERE namespace = ${namespace} AND payload IS NOT NULL
                ORDER BY expires_at DESC, claim OFFSET ${capacity}
              ))`;
          }),
        ),
      ),
    release: (key: string, claim: string) =>
      run(
        (sql) => sql`
          DELETE FROM public.effective_query_cache
          WHERE namespace = ${namespace} AND cache_key = ${key} AND claim = ${claim} AND payload IS NULL
        `,
      ),
    invalidate: (key: string) =>
      run(
        (sql) => sql`
          DELETE FROM public.effective_query_cache
          WHERE namespace = ${namespace} AND cache_key = ${key}
        `,
      ).pipe(Effect.asVoid),
    invalidateAll: run(
      (sql) =>
        sql`DELETE FROM public.effective_query_cache WHERE namespace = ${namespace}`,
    ).pipe(Effect.asVoid),
  };
};

export const persistentCache = <I, A, E, R>(
  db: typeof Lakebase.Service,
  lookup: (input: I) => Effect.Effect<A, E, R>,
  options: LakebaseQueryCacheOptions<I, A>,
) =>
  Effect.gen(function* () {
    const duration = yield* queryCacheTTL(options);
    if (Duration.isZero(duration))
      return yield* makeQueryCache(lookup, options);
    const secret = Redacted.value(options.secret);
    if (!options.namespace.trim() || Buffer.byteLength(secret) < 32)
      return yield* Effect.die(
        new RangeError(
          "Expected a query cache namespace and at least 32 secret bytes",
        ),
      );
    const ttl = Duration.toMillis(duration);
    const derive = (purpose: string) =>
      createHmac("sha256", secret)
        .update(JSON.stringify(["query-cache-v1", purpose, options.namespace]))
        .digest();
    const storage = store(
      db,
      derive("namespace").toString("hex"),
      ttl,
      options.capacity,
    );
    const crypto = envelope(derive("payload"));
    const owner = persistentOwner(derive("viewer"));
    const digest = derive("input");
    const encode = Schema.encodeEffect(Schema.toCodecJson(options.input), {
      onExcessProperty: "error",
    });
    const result = Schema.fromJsonString(Schema.toCodecJson(options.success));
    const encodeResult = Schema.encodeEffect(result, {
      onExcessProperty: "error",
    });
    const decodeResult = Schema.decodeEffect(result, {
      onExcessProperty: "error",
    });
    const keyOf = (input: I) =>
      Effect.gen(function* () {
        const partition = yield* owner;
        const value = yield* encode(input).pipe(Effect.mapError(failure));
        return createHmac("sha256", digest)
          .update(JSON.stringify([partition, ttl]))
          .update(canonical(value))
          .digest("hex");
      });

    type Work = { key: string; claim: string; input: I };
    const pending = yield* makePending(({ key, claim, input }: Work) =>
      Effect.suspend(() => lookup(input)).pipe(
        Effect.timeoutOrElse({
          duration: "90 seconds",
          orElse: () => Effect.fail(failure()),
        }),
        Effect.tap((value) =>
          encodeResult(value).pipe(
            Effect.mapError(failure),
            Effect.flatMap((text) =>
              Effect.try({
                try: () => crypto.seal(key + claim, text),
                catch: failure,
              }),
            ),
            Effect.flatMap((payload) => storage.publish(key, claim, payload)),
          ),
        ),
        Effect.onError(() => storage.release(key, claim).pipe(Effect.ignore)),
      ),
    );

    const get = (input: I, request?: { readonly refresh: boolean }) =>
      Effect.gen(function* () {
        const key = yield* keyOf(input);
        let refresh = request?.refresh;
        while (true) {
          const row = yield* storage.read(key);
          if (row && !row.expired && row.payload === null) {
            const joined = yield* Cache.getOption(pending, {
              key,
              claim: row.claim,
              input,
            });
            if (Option.isSome(joined)) return joined.value;
            yield* Effect.sleep("100 millis");
          } else if (row && !row.expired && row.payload !== null && !refresh) {
            const payload = row.payload;
            return yield* Effect.try({
              try: () => crypto.open(key + row.claim, payload),
              catch: failure,
            }).pipe(Effect.flatMap(decodeResult), Effect.mapError(failure));
          } else {
            const claim = randomUUID();
            const won = yield* storage
              .claim(key, claim, row?.claim ?? null)
              .pipe(
                Effect.onInterrupt(() =>
                  storage.release(key, claim).pipe(Effect.ignore),
                ),
              );
            if (won) return yield* Cache.get(pending, { key, claim, input });
          }
          refresh = false;
        }
      });
    return {
      get,
      invalidate: (input: I) =>
        keyOf(input).pipe(Effect.flatMap(storage.invalidate)),
      invalidateAll: storage.invalidateAll,
    };
  });
