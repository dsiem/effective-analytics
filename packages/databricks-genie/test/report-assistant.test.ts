import assert from "node:assert/strict";
import { test } from "node:test";
import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Redacted,
  Tracer,
} from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import * as ReportAssistant from "../src/report-assistant.js";

const config = {
  host: "https://workspace.example",
  token: Redacted.make("fixture"),
  spaceId: "space",
};
const dataset = { table: "repairs", filterInstructions: "" };
const question = {
  question: "Which repairs?",
  filters: {},
  context: {},
  continuation: null,
};

test("a failed wait returns a serializable receipt and resuming never resubmits", async () => {
  const methods: string[] = [];
  let available = false;
  const assistant = ReportAssistant.make(
    { ...config, token: "fixture" },
    dataset,
    async (url, init) => {
      const request = new Request(url, init);
      methods.push(request.method);
      if (
        request.method === "POST" &&
        request.url.endsWith("/conversations/c/messages")
      )
        return Response.json({ conversation_id: "c", message_id: "next" });
      if (request.method === "POST")
        return Response.json({
          conversation_id: "c",
          message: { message_id: "m" },
        });
      return available
        ? Response.json({
            conversation_id: "c",
            message_id: "m",
            status: "COMPLETED",
            attachments: [{ text: { content: "Done" } }],
          })
        : new Response(null, { status: 503 });
    },
  );
  const accepted = await Effect.runPromise(assistant.submit(question));
  assert.deepEqual(methods, ["POST"]);
  const error = await Effect.runPromise(
    Effect.flip(assistant.resume(accepted)),
  );
  assert.equal(error._tag, "AnswerUnavailable");
  assert.deepEqual(error.accepted, accepted);
  available = true;
  const result = await Effect.runPromise(
    assistant.resume(structuredClone(error.accepted)),
  );
  assert.deepEqual(result.text, ["Done"]);
  const reads = methods.length;
  const invalid = await Effect.runPromise(
    Effect.flip(assistant.resume({ ...accepted, messageId: "different" })),
  );
  assert.equal(invalid._tag, "InvalidReceipt");
  const expired = await Effect.runPromise(
    Effect.flip(assistant.ask({ ...question, continuation: "expired" })),
  );
  assert.equal(expired.message, "Start a new conversation.");
  for (const continuation of [
    result.continuation + ".extra",
    "other." + result.continuation.split(".")[1],
  ]) {
    const invalid = await Effect.runPromise(
      Effect.flip(assistant.submit({ ...question, continuation })),
    );
    assert.equal(invalid._tag, "ExpiredContinuation");
  }
  assert.equal(methods.length, reads);
  assert.equal(methods.filter((m) => m === "POST").length, 1);
  const followUp = await Effect.runPromise(
    assistant.submit({ ...question, continuation: result.continuation }),
  );
  assert.equal(followUp.messageId, "next");
  available = false;
  const unavailable = await Effect.runPromise(
    Effect.flip(assistant.ask(question)),
  );
  assert.equal(unavailable._tag, "AnswerUnavailable");
  assert.equal(unavailable.accepted.messageId, "m");
});

test("the assistant layer rejects invalid origins in the error channel", async () => {
  const error = await Effect.runPromise(
    Effect.service(ReportAssistant.Assistant).pipe(
      Effect.provide(
        ReportAssistant.layer(
          { ...config, host: "http://insecure.example" },
          dataset,
        ).pipe(Layer.provide(FetchHttpClient.layer)),
      ),
      Effect.flip,
    ),
  );
  assert.ok(error instanceof ReportAssistant.InvalidWorkspaceOrigin);
});

test("the assistant uses the supplied HTTP client and releases unread error bodies", async () => {
  const signals: AbortSignal[] = [];
  const http = HttpClient.make((request, url, signal) =>
    Effect.sync(() => {
      assert.equal(url.origin, config.host);
      assert.equal(request.headers.authorization, "Bearer fixture");
      signals.push(signal);
      return HttpClientResponse.fromWeb(
        request,
        new Response("private error", { status: 503 }),
      );
    }),
  );
  const error = await Effect.runPromise(
    Effect.gen(function* () {
      const assistant = yield* ReportAssistant.Assistant;
      return yield* Effect.flip(assistant.submit(question));
    }).pipe(
      Effect.provide(ReportAssistant.layer(config, dataset)),
      Effect.provideService(HttpClient.HttpClient, http),
    ),
  );
  assert.equal(error._tag, "SubmissionUnconfirmed");
  assert.doesNotMatch(JSON.stringify(error), /private error|fixture/);
  assert.deepEqual(
    signals.map((signal) => signal.aborted),
    [true],
  );
});

test("interrupting a submission releases the request while reading its body", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const reading = yield* Deferred.make<AbortSignal>();
      const assistant = ReportAssistant.make(
        config,
        dataset,
        async (_url, init) => {
          assert.equal(init?.redirect, "error");
          const signal = init.signal;
          assert.ok(signal);
          return new Response(
            new ReadableStream<Uint8Array>(
              {
                pull(controller) {
                  Deferred.doneUnsafe(reading, Effect.succeed(signal));
                  signal.addEventListener(
                    "abort",
                    () => controller.error(signal.reason),
                    { once: true },
                  );
                },
              },
              { highWaterMark: 0 },
            ),
          );
        },
      );
      const submission = yield* assistant
        .submit(question)
        .pipe(Effect.forkChild);
      const signal = yield* Deferred.await(reading);
      assert.equal(signal.aborted, false);
      yield* Fiber.interrupt(submission);
      assert.equal(signal.aborted, true);
    }).pipe(Effect.timeout("5 seconds")),
  );
});

test("Genie spans keep transport errors and malformed response bodies private", async () => {
  const spans: Tracer.NativeSpan[] = [];
  const tracer = Tracer.make({
    span(options) {
      const span = new Tracer.NativeSpan(options);
      spans.push(span);
      return span;
    },
  });
  const rejected = ReportAssistant.make(config, dataset, async (_, init) => {
    throw new Error(new Headers(init?.headers).get("authorization") ?? "");
  });
  const malformed = ReportAssistant.make(config, dataset, async (_, init) =>
    init?.method === "POST"
      ? Response.json({ conversation_id: "c", message: { message_id: "m" } })
      : new Response("PRIVATE_BODY"),
  );

  await Effect.runPromise(
    Effect.gen(function* () {
      yield* Effect.flip(rejected.submit(question));
      const receipt = yield* malformed.submit(question);
      yield* Effect.flip(malformed.resume(receipt));
    }).pipe(Effect.withTracer(tracer)),
  );

  const failedSpans: string[] = [];
  for (const { name, status } of spans) {
    if (status._tag !== "Ended" || !Exit.isFailure(status.exit)) continue;
    failedSpans.push(name);
    const errors = Cause.prettyErrors(status.exit.cause, {
      includeCauseInStack: true,
    });
    for (const error of errors)
      assert.doesNotMatch(
        error.stack ?? error.message,
        /Bearer fixture|PRIVATE_BODY/,
      );
  }
  assert.deepEqual(failedSpans, ["genie.submit", "genie.poll"]);
});
