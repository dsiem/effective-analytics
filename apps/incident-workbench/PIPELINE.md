# Check an external detection pipeline

Open **Rules**, select a published rule, then choose **Pipeline → Download test snapshot**. Save the file as `snapshot.json`. The JSON contains the latest published
version of each family, every published rule with reference SQL, and the exact
retained observations. Drafts are excluded. Paused rules are included so their
definitions can still be checked. Child SQL includes its complete inherited
condition. Each child is checked independently.

Replay `snapshot.json` through your own pipeline. Preserve each observation's `id`
and return the opening observation IDs per rule, before incident grouping,
severity selection, resolution, or deduplication into tickets. IDs belong only to
this snapshot. `at_ms` is Unix milliseconds. Nullable fields distinguish log and
metric observations. The same rows are available to reference SQL in the
`observations` table, with exactly the exported column names.

Compute SHA-256 over the **exact file bytes** you replayed, including whitespace.
For example, `shasum -a 256 snapshot.json` prints the fingerprint. Keep it attached
to the replay job and copy it into its output. Do not attach a newer snapshot's
fingerprint to old results. Write `actual.json` using the following format.

```json
{
  "snapshotSha256": "replace with the 64-character fingerprint",
  "rules": [
    { "id": "your-rule-id", "matches": [0, 12, 19] },
    { "id": "another-rule-id", "matches": [] }
  ]
}
```

Include every exported rule, including those with no matches. Each observation
may appear once per rule. Different rules may match the same observation. Array
order does not matter. The checker rejects missing rules, extra rules, duplicate
IDs, unknown observation IDs, malformed output, and a mismatched fingerprint.

From an installed repository checkout, run the checker.

```sh
cd apps/incident-workbench
node --import tsx pipeline-check.ts snapshot.json actual.json
```

The checker evaluates the exported reference SQL locally with the same PostgreSQL
engine and read-only restrictions as the workbench, then compares exact IDs.
JSON output lists `missing` IDs expected by SQL and `extra` IDs returned by your
pipeline. Exit status is **0** for agreement, **1** for disagreement or a reference
SQL error, and **2** for invalid inputs or execution failure. A SQL error produces
`null` differences, never a successful empty result.

For a shared pipeline that owns only certain rules, select them explicitly.

```sh
node --import tsx pipeline-check.ts snapshot.json actual.json --rule rule-a --rule rule-b
```

In that case, `actual.json` must contain exactly the selected rules. The fingerprint
still binds the complete export. Report the selected scope alongside CI results.
A subset passing makes no claim about omitted rules.

The fingerprint detects mixed snapshots. It cannot authenticate a pipeline run. Run only trusted exported SQL. Agreement covers only the retained observations in this export.
The checker does not publish rules or change the workbench.
