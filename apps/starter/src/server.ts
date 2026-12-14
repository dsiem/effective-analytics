import { createServer } from "node:http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { Config, Layer } from "effect";
import { HttpRouter } from "effect/http";
import * as StaticPages from "@effective-analytics/workbench-core/static-pages";
import { AppRoute } from "./navigation.js";
import { routes } from "./routes.js";

const app = Layer.merge(
  routes,
  StaticPages.layer(
    "dist/web",
    Object.values(AppRoute.routes).map((route) => route.path),
  ),
);
const server = NodeHttpServer.layerConfig(createServer, {
  host: Config.String("APP_BIND_HOST").pipe(Config.withDefault("127.0.0.1")),
  port: Config.Int("DATABRICKS_APP_PORT").pipe(Config.withDefault(3080)),
});
NodeRuntime.runMain(
  HttpRouter.serve(app).pipe(Layer.provide(server), Layer.launch),
);
