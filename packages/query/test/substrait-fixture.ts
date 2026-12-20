import { Q, Scalar, Provider } from "@effective-analytics/query";

export const source = Q.source("games", ["main", "scores"], {
  id: Scalar.int4,
  score: Scalar.nullable(Scalar.int4),
  extra: Scalar.int4,
});
export const Scores = Q.relation("Scores", {
  score: source.fields.score,
  id: Scalar.int4,
  extra: Scalar.int4,
});
export const minimum = Q.param("minimum", Scalar.int4);
export const table = Q.table(source);
export const report = Q.from(Scores).pipe(
  Q.where((r) => Q.gt(r.score, minimum)),
  Q.select((r) => ({ points: r.score, player: r.id })),
  Q.provide(Provider.bind(Scores, table)),
);
export const summary = table.pipe(
  Q.aggregate(
    () => ({}),
    ({ rows }) => ({ n: rows.count(), present: rows.count((r) => r.score) }),
  ),
);
export const ranked = table.pipe(
  Q.groupCount((r) => ({ score: r.score }), "n"),
  Q.orderBy((r) => [Q.desc(r.n), Q.asc(r.score)]),
  Q.take(Q.literal(Scalar.int4, 3)),
);
export const options = {
  profile: "datafusion-56",
  sources: [{ source, name: "scores" }],
  input: { minimum: 5 },
} as const;

const Visible = Q.relation("Visible", {
  score: source.fields.score,
  id: Scalar.int4,
});
export const restricted = Q.from(Visible).pipe(
  Q.provide(
    Provider.bind(
      Visible,
      Q.where(table, (r) => Q.gt(r.score, minimum)),
    ),
  ),
);
export const literal = table.pipe(
  Q.where((r) => Q.gt(r.score, 5)),
  Q.select((r) => ({ points: r.score, player: r.id })),
);
