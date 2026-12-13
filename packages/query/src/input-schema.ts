import { Schema } from "effect";
import type { Expression, RelNode } from "./ir.js";

// Only inspect relational and expression edges. Literal data and fixture rows
// are opaque, and providers can introduce server-private parameters.
export function logicalParameters(root: RelNode) {
  type Node = RelNode | Expression;
  const pending: Node[] = [root];
  const seen = new Set<Node>();
  const inputs = new Map<string, Extract<Expression, { _tag: "Param" }>>();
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
        inputs.set(node.name, node);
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
  return inputs;
}

export function logicalInputs(root: RelNode) {
  const inputs = logicalParameters(root);
  return inputs.size
    ? Schema.Struct(
        Object.fromEntries(
          Array.from(inputs, ([name, p]) => [
            name,
            Schema.toType(p.column.schema),
          ]),
        ),
      )
    : Schema.Record(Schema.String, Schema.Never);
}
