import { Schema } from "effect";

export const boundedText = (max: number) =>
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max));

export const UUIDv4 = Schema.String.check(Schema.isUUID(4));

export const Version = Schema.Int.check(Schema.isGreaterThan(0));
