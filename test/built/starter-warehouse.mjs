// Loaded only in the generated viewer server. Exercise the real HTTP and SQL
// clients, replacing the remote workspace at its fetch boundary.
import { readFile } from "node:fs/promises";

const metadata = await readFile(
  new URL("../../apps/starter/test/orders.json", import.meta.url),
  "utf8",
);
const paths = "/api/2.0/sql/statements";
let sequence = 0;
const startup = ["STOPPED", "STARTING"];
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const { origin, pathname } = new URL(request.url);
  const auth = request.headers.get("authorization");
  if (origin !== "https://workspace.invalid" || !auth)
    return new Response(null, { status: 403 });
  if (pathname === "/api/2.0/sql/warehouses/test") {
    if (auth === "Bearer denied-probe")
      return new Response(null, { status: 403 });
    const state = auth === "Bearer startup" ? startup.shift() : undefined;
    return Response.json({ state: state ?? "RUNNING" });
  }
  if (pathname.endsWith("/cancel")) {
    process.stdout.write("Cancelled " + pathname + "\n");
    return new Response(null, { status: 204 });
  }
  const id =
    pathname === paths ? "statement-" + ++sequence : pathname.split("/").at(-1);
  if (auth !== "Bearer ready")
    return Response.json({ statement_id: id, status: { state: "PENDING" } });
  const { statement } = await request.json();
  const describing = statement.startsWith("DESCRIBE");
  const rows = describing ? [[metadata]] : [];
  return Response.json({
    statement_id: id,
    status: { state: "SUCCEEDED" },
    manifest: {
      format: "JSON_ARRAY",
      total_chunk_count: 1,
      total_row_count: rows.length,
      schema: {
        columns: describing
          ? [{ name: "json_metadata" }]
          : JSON.parse(metadata).columns.map(({ name }) => ({ name })),
      },
    },
    result: { chunk_index: 0, row_count: rows.length, data_array: rows },
  });
};
