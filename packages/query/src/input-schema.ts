import { Schema } from "effect";
import type { Expression, RelNode } from "./ir.js";

// Only inspect relational and expression edges. Literal data and fixture rows
// are opaque, and providers can introduce server-private parameters.
export function logicalInputs(root: RelNode) {
  type Node = RelNode | Expression;
  const pending: Node[] = [root];
  const seen = new Set<Node>();
  const inputs = new Map<string, Schema.Top>();
  let node: Node | undefined;
  while ((node = pending.pop())) {
    if (seen.has(node)) continue;
    seen.add(node);
    switch (node._tag) {
      case "From":
      case "Table":
      case "Values":
      case "Literal":
      case "Column":
        break;
      case "Provide":
        throw new TypeError("Derive inputs before applying source providers");
      case "Param":
        if (inputs.has(node.name))
          throw new TypeError(`Parameter ${node.name} is separately declared`);
        inputs.set(node.name, Schema.toType(node.column.schema));
        break;
      case "IsNull":
      case "Reinterpret":
        pending.push(node.expression);
        break;
      case "ScalarCall":
        for (const arg of node.args) pending.push(arg);
        break;
      case "AggregateCall":
        if (node.argument) pending.push(node.argument.expression);
        break;
      case "Distinct":
        pending.push(node.input);
        break;
      case "Where":
        pending.push(node.input, node.predicate);
        break;
      case "Take":
        pending.push(node.input, node.limit);
        break;
      case "Order":
        pending.push(node.input);
        for (const sort of node.order) pending.push(sort.expression);
        break;
      case "Set":
        pending.push(node.left, node.right);
        break;
      case "Join":
        pending.push(
          node.left,
          node.right,
          node.on,
          ...Object.values(node.projection),
        );
        break;
      case "Select":
        pending.push(node.input, ...Object.values(node.projection));
        break;
      case "GroupCount":
      case "Breakdowns":
      case "Aggregate":
        pending.push(
          node.input,
          ...Object.values(node.group),
          ...Object.values(node.projection),
        );
        break;
      default: {
        const exhaustive: never = node;
        return exhaustive;
      }
    }
  }
  return inputs.size
    ? Schema.Struct(Object.fromEntries(inputs))
    : Schema.Record(Schema.String, Schema.Never);
}
