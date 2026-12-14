import { Config, ConfigProvider, Effect, Scope } from "effect";
import { HttpRouter } from "effect/http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { createServer } from "vite";
import { routes } from "./src/routes.js";

const dev = Effect.gen(function* () {
  const port = yield* Config.Port("DATABRICKS_APP_PORT").pipe(
    Config.withDefault(3080),
  );
  const app = yield* HttpRouter.toHttpEffect(routes);
  const api = yield* NodeHttpServer.makeHandler(app, {
    scope: yield* Scope.Scope,
  });
  const server = yield* Effect.acquireRelease(
    Effect.promise(() =>
      createServer({
        server: {
          // @workflow
          fs: {
            deny: [
              ".env",
              ".env.*",
              "*.{crt,pem,key,p12,pfx,cer,der}",
              ".npmrc",
              ".yarnrc.yml",
              "**/.git/**",
              "**/.local/**",
            ],
          },
          // @end
          host: "127.0.0.1",
          port,
          strictPort: process.env.DATABRICKS_APP_PORT !== undefined,
        },
        plugins: [
          {
            name: "reports",
            configureServer(vite) {
              vite.middlewares.use((request, response, next) => {
                if (request.url?.startsWith("/api/")) api(request, response);
                else next();
              });
            },
          },
        ],
      }),
    ),
    (server) => Effect.promise(() => server.close()),
  );
  yield* Effect.promise(() => server.listen());
  server.printUrls();
  return yield* Effect.never;
});
NodeRuntime.runMain(
  dev.pipe(
    Effect.provideService(
      ConfigProvider.ConfigProvider,
      ConfigProvider.fromEnvRecord({ ...process.env, REPORT_SOURCE: "demo" }),
    ),
    Effect.provide(NodeHttpServer.layerHttpServices),
    Effect.scoped,
  ),
);
