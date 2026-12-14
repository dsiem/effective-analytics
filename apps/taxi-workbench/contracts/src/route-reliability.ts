import { Schema } from "effect";
import { Day, Zip } from "./schema.js";
import { jobRunDetails } from "@effective-analytics/databricks-jobs/contracts";
import { UUIDv4 } from "@effective-analytics/workbench-core/contracts";

export const RouteReliabilityInput = Schema.Struct({
  baselineWeek: Day,
  comparisonWeek: Day,
  minimumTrips: Schema.Int.check(
    Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
  ),
});
export type RouteReliabilityInput = typeof RouteReliabilityInput.Type;

export const RouteReliabilitySubmission = Schema.Struct({
  input: RouteReliabilityInput,
  requestId: UUIDv4,
});
export const RouteReliabilityRunDetails = jobRunDetails(RouteReliabilityInput);

export const RouteReliabilityRow = Schema.Struct({
  pickupZip: Zip,
  dropoffZip: Zip,
  timeBand: Schema.Literals(["overnight", "morning", "afternoon", "evening"]),
  baselineCount: Schema.Int.check(Schema.isGreaterThan(0)),
  comparisonCount: Schema.Int.check(Schema.isGreaterThan(0)),
  baselineP90Minutes: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  comparisonP90Minutes: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
});

export const RouteReliabilityReport = Schema.Struct({
  input: RouteReliabilityInput,
  rows: Schema.Array(RouteReliabilityRow).check(Schema.isMaxLength(50)),
});
