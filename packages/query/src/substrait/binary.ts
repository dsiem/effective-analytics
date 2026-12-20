// A write-only subset of the protobuf wire format. All field numbers, types
// and cardinalities come from the pinned descriptor set in schema.ts.
import { fail } from "../planner-contracts.js";
import { schema } from "./schema.js";

type Schema = typeof schema;
type Kind = keyof Schema;
type Primitive = {
  string: string;
  bool: boolean;
  uint32: number;
  int32: number;
  int64: bigint;
};
type Value<T> = T extends Kind
  ? Message<T>
  : T extends keyof Primitive
    ? Primitive[T]
    : never;
export type Message<K extends Kind> = {
  -readonly [P in keyof Schema[K]]?: Schema[K][P] extends readonly [
    number,
    infer T,
    infer Repeated,
  ]
    ? Repeated extends true
      ? readonly Value<T>[]
      : Value<T>
    : never;
};

const utf8 = new TextEncoder();
const maxBytes = 1 << 20;
function varint(out: number[], n: number | boolean | bigint) {
  let bits = BigInt.asUintN(64, BigInt(n));
  while (bits >= 128n) {
    out.push(Number(bits & 127n) | 128);
    bits >>= 7n;
  }
  out.push(Number(bits));
}

// Visit the actual protobuf structure before reading any bound value.
export function checkDepth(message: object, depth = 0): void {
  // One relational node can lower to several nested protobuf messages.
  // Leave headroom under the consumer's protobuf recursion limit.
  if (depth > 90)
    fail(
      "UnsupportedFeature",
      ["Plan"],
      "Substrait message nesting exceeds 90 levels",
    );
  for (const value of Object.values(message)) {
    if (Array.isArray(value)) {
      for (const entry of value)
        if (typeof entry === "object") checkDepth(entry, depth + 1);
    } else if (typeof value === "object") checkDepth(value, depth + 1);
  }
}

function encode(name: Kind, message: object): number[] {
  const out: number[] = [];
  for (const [key, [field, kind, repeated]] of Object.entries(schema[name])) {
    if (!Object.hasOwn(message, key)) continue;
    const value = Reflect.get(message, key);
    for (const entry of repeated ? value : [value]) {
      // Repeated integers use the unpacked encoding. Zero is significant
      // for oneof literals and field indices.
      if (kind === "string" || Object.hasOwn(schema, kind)) {
        const bytes =
          kind === "string" ? utf8.encode(entry) : encode(kind as Kind, entry);
        varint(out, field * 8 + 2);
        varint(out, bytes.length);
        for (const byte of bytes) out.push(byte);
      } else {
        varint(out, field * 8);
        varint(out, entry);
      }
      if (out.length > maxBytes)
        fail(
          "UnsupportedFeature",
          ["Plan"],
          "Substrait plans are limited to 1 MiB",
        );
    }
  }
  return out;
}

export function toBinary(plan: Message<"Plan">) {
  return Uint8Array.from(encode("Plan", plan));
}
