import { createHash } from "node:crypto";
import { pipelineExport } from "./pipeline-export.ts";
import { defineConfig } from "vite";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { Schema } from "effect";
import { commit, readSnapshot, RequestBody, type Snapshot } from "./changes.ts";
import { seed } from "./seed.ts";

export default defineConfig({
  optimizeDeps: { exclude: ["@electric-sql/pglite"] },
  worker: { format: "es" },
  server: {
    watch: { ignored: ["**/.incidents*"] },
    cors: false,
    fs: {
      deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.incidents*"],
    },
  },
  plugins: [
    {
      name: "incident-api",
      configureServer(server) {
        const file = process.env.INCIDENT_FILE || ".incidents.json";
        const persist = (s: Snapshot) => {
          writeFileSync(file + ".tmp", JSON.stringify(s), { mode: 0o600 });
          renameSync(file + ".tmp", file);
        };
        if (!existsSync(file))
          persist({ revision: 0, workspace: seed(Date.now()) });
        server.middlewares.use("/api/incidents", async (req, res) => {
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "no-store");
          const fail = (status: number, error: string) => {
            res.statusCode = status;
            res.end(JSON.stringify({ error }));
          };
          const { host, origin } = req.headers;
          if (
            !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
              req.socket.remoteAddress ?? "",
            ) ||
            !host ||
            !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) ||
            (origin && origin !== "http://" + host)
          )
            return fail(403, "Local requests only.");
          try {
            const read = () =>
              readSnapshot(JSON.parse(readFileSync(file, "utf8")));
            if (req.method === "GET") {
              res.end(JSON.stringify(read()));
              return;
            }
            if (req.method !== "POST") return fail(405, "Use GET or POST.");
            if (
              req.headers["content-type"]?.split(";")[0] !== "application/json"
            )
              return fail(415, "Send JSON.");
            let body = "";
            req.setEncoding("utf8");
            for await (const part of req) {
              body += part;
              if (body.length > 1000000) return fail(413, "Request too large.");
            }
            const input = Schema.decodeUnknownSync(RequestBody)(
              JSON.parse(body),
            );
            const current = read();
            if (input.revision !== current.revision)
              return fail(
                409,
                "The workspace changed. Review the latest data and retry.",
              );
            const fingerprint =
              input.change.kind === "pipelineCheck"
                ? createHash("sha256")
                    .update(pipelineExport(current.workspace))
                    .digest("hex")
                : undefined;
            const next = commit(current, input.change, Date.now(), fingerprint);
            if (next !== current) persist(next);
            res.end(JSON.stringify(next));
          } catch (error) {
            fail(
              400,
              error instanceof Error
                ? error.message
                : "Could not process request.",
            );
          }
        });
      },
    },
  ],
});
