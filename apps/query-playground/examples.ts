import type { Lesson, LessonInput } from "./protocol.js";

const expressions = "scalar-expressions";
const contracts = "query-and-provider-contracts";
const plans = "plans-and-resources";

export const examples = {
  read: {
    group: "Getting started",
    icon: "›_",
    guide: "run-your-first-query",
    title: "Run a typed query",
    intro:
      "You’ve got a live PostgreSQL database in this tab. Try a different page size and watch the TypeScript and the rows change together.",
    control: "Row limit",
    options: [
      { label: "0", input: { lesson: "read", limit: 0 } },
      { label: "1", input: { lesson: "read", limit: 1 } },
      { label: "2", input: { lesson: "read", limit: 2 } },
      { label: "3", input: { lesson: "read", limit: 3 } },
    ],
  },
  stock: {
    group: "Getting started",
    icon: "↓",
    guide: contracts,
    title: "Filter, sort and limit",
    intro:
      "There’s room for two products on the next truck. Pick a low-stock threshold and give the emptiest bins first dibs.",
    control: "Restock below",
    options: [
      { label: "10 units", input: { lesson: "stock", threshold: 10 } },
      { label: "15 units", input: { lesson: "stock", threshold: 15 } },
      { label: "30 units", input: { lesson: "stock", threshold: 30 } },
    ],
  },
  sql: {
    group: "Getting started",
    icon: "≡",
    guide: plans,
    title: "Inspect generated SQL",
    intro:
      "What would a click on a column header send to the database? Switch the sort order and look for ORDER BY in the generated SQL.",
    control: "Sort by",
    options: [
      { label: "Name A–Z", input: { lesson: "sql", by: "product" } },
      { label: "Most units", input: { lesson: "sql", by: "units" } },
    ],
  },
  source: {
    group: "Composable queries",
    icon: "⇄",
    guide: "supply-your-own-relations",
    title: "Swap a source",
    intro:
      "Write a directory against a handful of test users. Now point it at a real table. How much of the query has to change?",
    control: "Users provider",
    options: [
      { label: "Inline rows", input: { lesson: "source", source: "inline" } },
      {
        label: "PostgreSQL table",
        input: { lesson: "source", source: "table" },
      },
    ],
  },
  filters: {
    group: "Composable queries",
    icon: "∧",
    guide: expressions,
    title: "Combine filters",
    intro:
      "You remember a name starting with M and a west account. How much wider does the search get if only one clue has to be right?",
    control: "Conditions to match",
    options: [
      { label: "Both", input: { lesson: "filters", match: "both" } },
      { label: "Either", input: { lesson: "filters", match: "either" } },
      { label: "Neither", input: { lesson: "filters", match: "neither" } },
    ],
  },
  join: {
    group: "Composable queries",
    icon: "⋈",
    guide: "outer-joins-and-set-operations",
    title: "Join relations",
    intro:
      "Ana signed up yesterday. Why is she missing from the customer report? Join the directory to order counts and see who gets left out.",
    control: "Join",
    options: [
      { label: "Inner join", input: { lesson: "join", includeAll: false } },
      { label: "Left join", input: { lesson: "join", includeAll: true } },
    ],
  },
  sets: {
    group: "Composable queries",
    icon: "∪",
    guide: "outer-joins-and-set-operations",
    title: "Combine result sets",
    intro:
      "Mei (2) shopped in both regions. Ravi (8) ordered twice in the west. Build a mailing list that never sends the same offer twice.",
    control: "Set operator",
    options: [
      { label: "Union", input: { lesson: "sets", operator: "union" } },
      { label: "Intersect", input: { lesson: "sets", operator: "intersect" } },
      { label: "Except", input: { lesson: "sets", operator: "except" } },
    ],
  },
  aggregate: {
    group: "Analytics",
    icon: "∑",
    guide: "calculate-a-summary-by-region",
    title: "Group and count",
    intro:
      "Which accounts have enough orders for a volume discount? Move the cutoff and see how a filter on totals becomes a SQL HAVING clause.",
    control: "Minimum orders",
    options: [
      { label: "1", input: { lesson: "aggregate", minOrders: 1n } },
      { label: "2", input: { lesson: "aggregate", minOrders: 2n } },
      { label: "4", input: { lesson: "aggregate", minOrders: 4n } },
    ],
  },
  arithmetic: {
    group: "Analytics",
    icon: "÷",
    guide: expressions,
    title: "Calculate columns",
    intro:
      "The warehouse has 25 washers and three box sizes. Can you pack them all without leaving a single washer loose?",
    control: "Units per box",
    options: [
      { label: "4", input: { lesson: "arithmetic", boxSize: 4 } },
      { label: "6", input: { lesson: "arithmetic", boxSize: 6 } },
      { label: "12", input: { lesson: "arithmetic", boxSize: 12 } },
    ],
  },
  time: {
    group: "Analytics",
    icon: "◷",
    guide: expressions,
    title: "Dates and durations",
    intro:
      "Mei clocked in at 23:50 and out at 00:02:30 the next day. Ana’s still working. Calculate elapsed time across midnight.",
    control: "Duration in",
    options: [
      { label: "Seconds", input: { lesson: "time", minutes: false } },
      { label: "Minutes", input: { lesson: "time", minutes: true } },
    ],
  },
  missing: {
    group: "Analytics",
    icon: "?",
    guide: expressions,
    title: "Handle missing values",
    intro:
      "It’s 9 a.m. and Ana hasn’t clocked out. For a snapshot of the morning shift, fill in a cutoff for anyone still on the clock.",
    control: "Open shifts",
    options: [
      { label: "Keep null", input: { lesson: "missing", fallback: false } },
      { label: "Use 9 a.m.", input: { lesson: "missing", fallback: true } },
    ],
  },
  breakdowns: {
    group: "Analytics",
    icon: "⊞",
    guide: "compare-several-breakdowns",
    title: "Multiple breakdowns",
    intro:
      "Two charts, one query. Count orders by shop for one chart and by channel for the other. Compare those totals with a count for each shop–channel pair.",
    control: "Group orders by",
    options: [
      { label: "Each pair", input: { lesson: "breakdowns", separate: false } },
      {
        label: "Independent totals",
        input: { lesson: "breakdowns", separate: true },
      },
    ],
  },
  prepare: {
    group: "Application patterns",
    icon: "↻",
    guide: plans,
    title: "Prepare and reuse",
    intro:
      "Every change to a restock alert needs fresh results. Prepare the low-stock query once, then try three thresholds against the same plan.",
    control: "Restock below",
    options: [
      { label: "5 units", input: { lesson: "prepare", threshold: 5 } },
      { label: "10 units", input: { lesson: "prepare", threshold: 10 } },
      { label: "15 units", input: { lesson: "prepare", threshold: 15 } },
    ],
  },
  report: {
    group: "Application patterns",
    icon: "▥",
    guide: plans,
    title: "Build a report",
    intro:
      "One sales card, three shops. Switch to the newly opened Hill shop to see what the dashboard shows before the first sale.",
    control: "Shop",
    options: [
      { label: "Pier", input: { lesson: "report", shop: "Pier" } },
      { label: "Park", input: { lesson: "report", shop: "Park" } },
      { label: "Hill", input: { lesson: "report", shop: "Hill" } },
    ],
  },
  tenant: {
    group: "Application patterns",
    icon: "⚑",
    guide: "supply-your-own-relations",
    title: "Find the tenant bug",
    intro:
      "Ravi placed two west orders. Mei placed just one. So why does Mei top the west leaderboard? Try changing which orders the report can see.",
    control: "Orders provider",
    options: [
      { label: "All orders", input: { lesson: "tenant", filtered: false } },
      {
        label: "West orders only",
        input: { lesson: "tenant", filtered: true },
      },
    ],
  },
  plan: {
    group: "Execution",
    icon: "▷",
    guide: "reuse-a-plan-across-requests",
    title: "Plan and execute",
    intro:
      "See what PostgreSQL will receive before reading a single row. Then run the plan twice with different page sizes.",
    control: "Execution",
    options: [
      { label: "Plan only", input: { lesson: "plan", limit: null } },
      { label: "Limit 1", input: { lesson: "plan", limit: 1 } },
      { label: "Limit 3", input: { lesson: "plan", limit: 3 } },
    ],
  },
  dialects: {
    group: "Execution",
    icon: "⇆",
    guide: "run-a-query-on-apache-spark-sql",
    title: "Compare SQL dialects",
    intro:
      "Take the same restock query from PostgreSQL to Spark SQL. Compare the generated identifiers and parameter markers without connecting to a cluster.",
    control: "Target",
    options: [
      {
        label: "PostgreSQL",
        input: { lesson: "dialects", dialect: "postgres" },
      },
      {
        label: "Spark SQL preview",
        input: { lesson: "dialects", dialect: "spark" },
      },
    ],
  },
} satisfies {
  [Key in Lesson]: {
    group: string;
    icon: string;
    guide: string;
    title: string;
    intro: string;
    control: string;
    options: [
      { label: string; input: Extract<LessonInput, { lesson: Key }> },
      ...{ label: string; input: Extract<LessonInput, { lesson: Key }> }[],
    ];
  };
};
