# How rule versions work

A rule starts as a description of an event or sequence. Its reference query defines which observations count as instances. A pipeline can find those instances by any equivalent computation. The workbench compares the observations each implementation selects, before triage chooses a winning classification.

## Review a change

1. Open **Rules**, create or edit a rule, and save. Leave the name blank to use the first line. You can stop after the description or the reference query. Each save creates a draft version. Existing detection keeps using the published version.
2. In the full-page editor, use **Test draft** to check changes without saving a version. Edits survive navigation within the open app. **Cancel** discards them. Save before reloading or closing the tab. Use **Find instances** to run the saved SQL. Use **Check all rules** to check every latest definition, including paused rules. Expand a result to inspect the opening observations.
3. Open **Review**. In the version history, compare an earlier version with the latest. Check both the SQL and the pipeline. If only the pipeline changes, the reference matches should stay the same. If the intended behavior changes, inspect which instances each version adds or removes.
4. Submit the family for review. A reviewer can request changes with a note or approve and publish. Editing creates a fresh draft and leaves the decision attached to the reviewed version. Pausing detection is independent of publication. Late evidence uses the version that opened the incident and respects current pauses.

## Why versions cover a family

A restart can match both a configuration change and a security alert. Changing the restart condition changes both subrules. Changing either subrule's severity can change the winning ticket. A version therefore includes the root and all descendants. Publishing switches them together. Unrelated roots have independent review histories.

Per-rule publication would require pinning and coordinating ancestor versions. A single release for the entire catalog would couple unrelated edits. Family snapshots cost extra storage when only one member changes. They keep the inherited conditions and competing classifications together for replay.

## Implementation boundaries

- The workspace keeps the latest definitions under stable rule IDs. Tickets and historical counts keep those IDs across edits. `versions(workspace, id)` reconstructs the family history. Existing workspaces start at a published baseline. The migration derives initial descriptions and SQL from old conditions once. Later edits keep the SQL independent.
- `commit` is the write boundary for the local API and browser storage. Review decisions name a specific version. The workspace revision protects concurrent writes. `liveRules(workspace)` selects published tasks and applies operational pauses.
- `ingest` handles incoming observations. The built-in pipeline supports metric thresholds, relative changes and literal log matches. Subrules use the same device within ten minutes either side of the opening event. More general ordered sequences can remain SQL-only until the pipeline supports them.
- `pipelineMatches(workspace)` runs the detector over retained observations and records every matching task before sibling ranking. The built-in matcher reuses one device and time window across matching roots and their descendants. A pipeline can share signal scans, cache results or materialize intermediate data across rules. Its comparison contract is one set of opening observation IDs per rule. Keep the SQL independent when changing the pipeline.
- `runReferences(workspace, id, baseline?)` runs in a disposable browser worker. A null ID checks the latest catalog. A family baseline compares both versions on one input. The worker runs saved SQL only on explicit request. Results expire when the workspace changes.

## Write a reference query

Use one read-only PostgreSQL query over `observations`. Return one integer column named `id`, once per opening observation. IDs are zero-based positions in this snapshot. Two observations can share a timestamp. A child query includes its full ancestry.

For example, find restarts preceded by a configuration change in the previous ten minutes. This example requires strict ordering. The built-in restart subrule also accepts simultaneous or later changes.

```sql
SELECT r.id
FROM observations r
WHERE strpos(lower(r.line), 'app restarted') > 0
  AND EXISTS (
    SELECT 1 FROM observations c
    WHERE c.device = r.device
      AND c.at_ms >= r.at_ms - 600000
      AND c.at_ms < r.at_ms
      AND strpos(lower(c.line), 'configuration changed') > 0
  )
```

Each row has `device`, `version` (device software) and `at_ms` (Unix milliseconds). Logs have `line`. Metrics have `metric`, `value` and `previous`. Unused signal columns are null.

## What agreement establishes

Checks use up to 2,000 retained submissions, including unmatched observations. The generated investigation recording and the ticket reporting period do not enter the comparison. A missing match is present only in SQL. An extra match is present only in the pipeline. Empty results provide no positive examples. A query error or absent implementation leaves that comparison unavailable.

Agreement applies to these inputs and the current evaluator. It cannot establish equivalence for unseen inputs, verify the prose, or reconstruct a past deployment's binaries or input stream. Compare boundary cases and representative data before publishing. Publication is a reviewer decision. The app allows publication without a passing comparison. The local review records a supplied name and decision. It has no authenticated reviewer roles or enforced separation of duties.
