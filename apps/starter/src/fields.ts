import { Q, Scalar } from "@effective-analytics/query";

export const Records = Q.relation("Records", {
  Dispatch_ID: Scalar.text,
  Date: Scalar.date,
  Collection: Scalar.text,
  Finish: Scalar.text,
  Pieces: Scalar.int4,
  Studio: Scalar.text,
});
