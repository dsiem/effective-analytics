import { Schema, SchemaAST } from "effect";
import type { Explanation } from "./planner-contracts.js";
import type { ReadContract } from "./read.js";

export type Binding =
  | { readonly contract: ReadContract }
  | { readonly plan: { readonly explanation: Explanation } };

// Compare declarations at registration. A prepared query has physical providers,
// so compare its public parameter names with the completed plan instead.
export function checkBinding(contract: ReadContract, read: Binding) {
  if ("contract" in read) {
    if (
      read.contract.payload !== contract.payload ||
      read.contract.row !== contract.row
    )
      throw new TypeError(
        "Bind the same read declaration or adapt the input explicitly",
      );
    return;
  }
  if (!("plan" in read))
    throw new TypeError("Expected a declared or prepared read");
  const input = Schema.toType(contract.payload).ast;
  if (
    !SchemaAST.isObjects(input) ||
    input.indexSignatures.some((index) => !SchemaAST.isNever(index.type))
  )
    throw new TypeError("Prepared reads require fixed parameter names");
  const names = new Set(read.plan.explanation.parameters.map((p) => p.name));
  const keys = input.propertySignatures.map((p) => String(p.name));
  const ignored = keys.filter((key) => !names.has(key));
  if (ignored.length)
    throw new TypeError(
      `Prepared read ignores contract inputs: ${ignored.join(", ")}`,
    );
  if (keys.length !== names.size)
    throw new TypeError(
      "Supply private parameters through an explicit adapter",
    );
}
