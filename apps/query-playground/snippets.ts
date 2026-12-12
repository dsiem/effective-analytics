import type { LessonInput } from "./protocol.js";

const firstUsersCode = `const ordered = Q.orderBy(inline, (user) => [
  Q.asc(user.id),
]);
const firstUsers = Q.take(
  ordered, Q.param("limit", Scalar.int4),
);`;

const stockCode = `const lowStock = inventory.pipe(
  Q.where(row => Q.lt(
    row.units, Q.param("threshold", Scalar.int4),
  )),
  Q.orderBy(row => [Q.asc(row.units)]),
  sorted => Q.take(sorted, Q.literal(Scalar.int4, 2)),
);`;

export function codeFor(input: LessonInput): string {
  switch (input.lesson) {
    case "read":
      return `const fields = { id: Scalar.int4, name: Scalar.text };
const inline = Q.values(fields, [
  { id: 2, name: "Mei" },
  { id: 3, name: "Ana" },
  { id: 8, name: "Ravi" },
], [["id"]]);

${firstUsersCode}

yield* compute.run(firstUsers, { limit: ${input.limit} });`;
    case "stock":
      return `${stockCode}

yield* compute.run(lowStock, { threshold: ${input.threshold} });`;
    case "sql":
      return `const query = inventory.pipe(
  Q.orderBy(row => [${input.by === "units" ? "Q.desc(row.units)" : "Q.asc(row.product)"}]),
);

const plan = yield* compute.plan(query);
const rows = yield* compute.execute(plan, {});`;
    case "join":
      return `const counts = orderRecords.pipe(
  Q.groupCount(o => ({ userId: o.userId }), "orders"),
);

const query = Q.${input.includeAll ? "leftJoin" : "innerJoin"}(
  inline, counts,
  (u, c) => Q.eq(u.id, c.userId),
  (u, c) => ({ name: u.name, orders: c.orders }),
).pipe(Q.orderBy(row => [Q.asc(row.name)]));

yield* compute.run(query);`;
    case "time":
      return `const query = shifts.pipe(
  Q.select(row => {
    const seconds = Q.timestampDiffSeconds(
      row.start, row.end,
    );
    return {
      name: row.name,
      day: Q.dateOf(row.start),
      hour: Q.hour(row.start),
      duration: ${input.minutes ? "Q.divide(seconds, 60)" : "seconds"},
    };
  }),
  Q.orderBy(row => [Q.asc(row.day)]),
);

yield* compute.run(query);`;
    case "missing":
      return `const query = shifts.pipe(
  Q.select(row => ({
    name: row.name,
    end: ${input.fallback ? 'Q.coalesce(row.end, "2026-03-02 09:00:00")' : "row.end"},
  })),
  Q.orderBy(row => [Q.asc(row.name)]),
);

yield* compute.run(query);`;
    case "breakdowns":
      return `const query = sales.pipe(
  Q.${input.separate ? "breakdowns" : "groupCount"}(
    ({ shop, channel }) => ({ shop, channel }),
    ${input.separate ? "rows => ({ orders: rows.count() })" : '"orders"'},
  ),
  Q.orderBy(row => [
    ${input.separate ? "Q.asc(row.dimension),\n    " : ""}Q.asc(row.shop), Q.asc(row.channel),
  ]),
);

yield* compute.run(query);`;
    case "prepare":
      return `${stockCode}

const reads = yield* compute.prepare({ lowStock });

yield* reads.lowStock.all({ threshold: ${input.threshold} });`;
    case "report":
      return `const byShop = sales.pipe(
  Q.where(sale =>
    Q.eq(sale.shop, Q.param("shop", Scalar.text)),
  ),
  Q.aggregate(() => ({}), ({ rows }) => ({
    orders: rows.count(),
    revenue: Q.coalesce(rows.sum(s => s.amount), 0),
  })),
);

const reads = yield* compute.prepare({ byShop });
yield* reads.byShop.exactlyOne({ shop: "${input.shop}" });`;
    case "dialects":
      return `${stockCode}

const plan = yield* ${input.dialect}.plan(lowStock);
${input.dialect === "spark" ? "const sql = plan.sql;" : "yield* postgres.execute(plan, { threshold: 15 });"}`;
    case "plan":
      return `${firstUsersCode}

const plan = yield* compute.plan(firstUsers);
const { sql, explanation } = plan;${
        input.limit === null
          ? ""
          : `

const rows = yield* compute.execute(plan, {
  limit: ${input.limit},
});`
      }`;
    case "source":
      return `const directory = Q.from(Users).pipe(
  Q.orderBy((user) => [Q.asc(user.id)]),
);

const source = ${input.source === "inline" ? 'Q.values(\n  Users.fields, directoryRows, [["id"]],\n)' : "Q.table(usersTable)"};
const query = directory.pipe(Q.provide(Provider.bind(Users, source)));

yield* compute.run(query);`;
    case "tenant":
      return `${
        input.filtered
          ? `const westOrders = Q.where(orderRecords,
  (order) => Q.eq(order.tenant, tenantId),
);

`
          : ""
      }const query = Q.provide(leaderboard,
  Provider.merge(
    Provider.bind(Users, westUsers),
    Provider.bind(Orders, ${input.filtered ? "westOrders" : "orderRecords"}),
  ),
);

yield* compute.run(query, {
  tenantId: "west", limit: 2,
});`;
    case "aggregate":
      return `const minOrders = Q.param("minOrders", Scalar.int8);
const query = orderRecords.pipe(
  Q.groupCount((order) => ({ tenant: order.tenant }), "orders"),
  Q.where((row) => Q.gte(row.orders, minOrders)),
  Q.orderBy((row) => [Q.asc(row.tenant)]),
);

yield* compute.run(query, { minOrders: ${input.minOrders}n });`;
    case "filters": {
      const predicate = {
        both: "Q.and(inWest, startsWithM)",
        either: "Q.or(inWest, startsWithM)",
        neither: "Q.not(Q.or(inWest, startsWithM))",
      }[input.match];
      return `const matching = Q.where(userRecords, (user) => {
  const inWest = Q.eq(user.tenant, "west");
  const startsWithM = Q.like(user.name, "M%");
  return ${predicate};
});
const query = matching.pipe(Q.orderBy((user) => [Q.asc(user.id)]));

yield* compute.run(query);`;
    }
    case "arithmetic":
      return `const boxSize = Q.param("boxSize", Scalar.int4);
const packed = Q.select(inventory, (row) => ({
  product: row.product,
  units: row.units,
  fullBoxes: Q.divide(row.units, boxSize),
  looseUnits: Q.mod(row.units, boxSize),
}));
const query = packed.pipe(Q.orderBy((row) => [Q.asc(row.product)]));

yield* compute.run(query, { boxSize: ${input.boxSize} });`;
    case "sets":
      return `const customersIn = (tenant: string) => {
  const orders = Q.where(orderRecords, (order) => Q.eq(order.tenant, tenant));
  return Q.select(orders, (order) => ({
    userId: order.userId,
  }));
};
const west = customersIn("west");
const east = customersIn("east");
const customers = Q.${input.operator}(west, east);
const query = customers.pipe(Q.orderBy((row) => [Q.asc(row.userId)]));

yield* compute.run(query);`;
  }
}

export function observationFor(input: LessonInput): string {
  switch (input.lesson) {
    case "read":
      return input.limit === 0
        ? "Zero is a valid page size. The result is an empty array."
        : "TypeScript infers a number for id and a string for name. Change the limit to fetch a different number of rows with the same shape.";
    case "stock":
      return input.threshold === 30
        ? "All three products qualify. Washers have 25 units in stock, so the two emptier bins win."
        : "Compare 15 and 30. A higher threshold lets more products qualify, but only two can make the cut.";
    case "sql":
      return input.by === "units"
        ? "Washers jump to the top. Look for DESC in the plan below."
        : "Bolts come first alphabetically. Switch to Most units to change both the column and the direction.";
    case "source":
      return input.source === "table"
        ? "Same three people, same directory query. The plan now names public.users as its source."
        : "Open the plan to find VALUES. Switch providers and watch it turn into a table read.";
    case "filters":
      return {
        both: "Only Mei matches both clues.",
        either: "Ravi joins Mei on the list because he has a west account.",
        neither:
          "Ana is the only one who matches neither clue. NOT wraps the entire OR expression.",
      }[input.match];
    case "join":
      return input.includeAll
        ? "There’s Ana. The left join keeps her row and marks the missing order count as null."
        : "An inner join needs a match on both sides. Ana has no orders yet.";
    case "sets":
      return {
        union:
          "Ravi appears once even though he ordered twice. UNION removes duplicates.",
        intersect: "Only Mei appears on both lists.",
        except:
          "Subtract the east list from the west list and only Ravi remains.",
      }[input.operator];
    case "aggregate":
      return input.minOrders === 4n
        ? "There are four orders in all, but no single tenant has four."
        : "The west account has three orders and the east account has one. The cutoff applies after counting.";
    case "arithmetic":
      return "One washer always escapes. Integer division counts full boxes and the remainder tells you what’s loose.";
    case "time":
      return input.minutes
        ? "Mei worked 12.5 minutes. Dividing a double keeps the half minute. Ana’s duration stays null."
        : "Mei’s shift crossed midnight and lasted 750 seconds. The day and hour refer to the start.";
    case "missing":
      return input.fallback
        ? "Only Ana gets the cutoff. The result now has a non-null end time for every shift. The stored rows stay untouched."
        : "Ana’s missing end time is meaningful. Keep it when you need to distinguish open shifts.";
    case "breakdowns":
      return input.separate
        ? "Each chart counts the same four orders. Use dimension to split the rows before plotting. A null marks the unused key here."
        : "Park had two counter sales. How many counter sales were there across both shops? Switch to independent totals.";
    case "prepare":
      return "Only the threshold changes. Each call to .all runs the prepared read again with a fresh value.";
    case "report":
      return input.shop === "Hill"
        ? "No sales, yet the card still gets one row. COUNT returns zero and coalesce turns the missing sum into zero."
        : "Both Pier and Park had two orders. Switch shops to compare revenue, then try Hill with no sales.";
    case "tenant":
      return input.filtered
        ? "Ravi wins. Filtering both inputs before counting keeps Mei’s east order out of the west ranking."
        : "Mei wins the tie on user ID. Filtering users alone let her east order sneak into the west total.";
    case "plan":
      return input.limit === null
        ? "Planning gives you the SQL and named inputs before you ask for rows."
        : "Compare the limits. The SQL keeps its placeholder even as the page size changes.";
    case "dialects":
      return input.dialect === "spark"
        ? "Spark uses backticks and named parameters. This plan was compiled in your browser."
        : "PostgreSQL uses double quotes and numbered parameters. Switch to Spark SQL to compare the same query.";
  }
}
