# How rule versions work

The author describes an event. The reference SQL identifies its instances. A data engineer decides how to produce those instances in the actual pipeline. A single job can implement many rules, share scans, cache signals or materialize intermediate results.

## Author and review

1. Open **Detection rules → New rule**. Describe the event or sequence. Leave the name blank to use the first line. Save a description on its own or add SQL. Each save creates a family draft.
2. Use **Test draft** to run the SQL before saving. Edits survive navigation within the open app. **Cancel** discards them. Save before reloading or closing the tab.
3. **Find instances** runs the saved query. **Check all rules** checks the latest definitions, including drafts. Expand a result to inspect the opening observations.
4. In **Review**, compare any earlier family version with the latest on the same observations. Inspect added and removed instances. Submit the family for review. A reviewer can request changes with a note or approve and publish. Editing creates a fresh draft and preserves earlier decisions.
5. Publication requires reference SQL on the root. Each published rule with SQL appears in **Awaiting report** until engineering reports that version. A description-only child can stay in the family and gain SQL later.

## Keep an investigation as a test case

In **Evidence**, select the pins you want to carry over. Save any edits to their notes and the incident conclusion. Open **Draft a detection rule** and choose a new or existing rule. The editor takes a copy of that context.

Name the example. Mark individual submitted observations **Should match** or **Should not match**. The labels apply to the opening IDs returned by this rule’s reference SQL, before the family chooses a classification. Unmarked rows supply sequence context. Saving at least one label preserves all submitted rows in the selected device, version and investigation window, including rows hidden by log filters. Without labels, the example stores only context. Generated charts and aggregates can support a finding but cannot supply SQL rows.

In **Review**, expand an example and choose **Replay example**. The latest definition and the comparison version use the same frozen inputs. A query error or an absent earlier definition leaves the expectation unavailable. Reopening the investigation follows the saved filters against current data.

For example, label a restart five minutes after a configuration change as planned. Label a restart five minutes before a change on another device as unplanned. The seeded planned restart query accepts both. Try the ordered query below and compare the two versions. The second restart should return to manual triage if no other subrule matches.

Submitting, requesting changes or publishing saves the displayed check with that action. **Version history → Show saved review evidence** reopens the result, including its inputs, after telemetry expires. Run the desired comparison immediately before the action. Each action records one result. These are local review records supplied by the client.

## Implement and report a release

The catalogue and rule header show the latest definition, the last reported implementation and snapshot verification separately. Verification stays **Unknown** until someone imports checker output for that published rule version. A release note or evidence link alone leaves verification unchanged. Open **Pipeline** for the checked job revision, scope, differences and earlier results. Changes to exported observations or published definitions make previous checks historical.

Open **Pipeline** for the exact published definition, even while the next draft is under review. Implement and deploy in your usual repository and job system. The workbench sends no notification and issues no deployment commands.

Use **Download test snapshot** and the [external checker](PIPELINE.md) to compare a job's output against one or more published queries. To compare two releases, replay both against the same export and retain both reports. Limit access to the exported telemetry as you would the original data.

After deployment, enter your name, pipeline or job, deployed revision and optional test evidence. Mark the published version implemented. Several rules can reference the same job and release. A report records what the engineer says is deployed. The app cannot independently verify deployment or the linked evidence.

A later publication leaves the previous report visible and marks the new version pending. Record a replacement release or withdraw an incorrect report through **Update report**. History preserves both actions. A rule has one current report. Recording, replacing or withdrawing it leaves definitions, review decisions and external jobs unchanged.

## Why versions cover a family

A restart can match both a configuration change and a security alert. Changing the restart definition affects both subrules. Changing either subrule's severity can change the winning ticket. A version therefore includes the root and all descendants. Publishing switches the approved definitions together. Each engineering report names one rule and one family version. Even an unchanged sibling needs a fresh report after publication because inherited behavior may have changed.

## What runs locally

- Existing workspaces start at a published baseline. Migration derives descriptions and SQL from old conditions once. Stable rule IDs preserve ticket counts. `versions(workspace, id)` reconstructs each family. `commit` checks changes for the local API and browser storage. Workspace revisions protect concurrent writes.
- Seeded and migrated rules retain their fixed demo matchers. Editing SQL leaves these matchers unchanged. Removing SQL removes the matcher from that draft. New rules have no demo matcher. An external job can [send a classified detection to the local API](README.md#receive-an-external-detection) to open a ticket under a published version.
- Only the local demo processes **Submit telemetry**. It uses published matchers and incident policy. Pausing an ancestor pauses the branch. Late evidence uses the version that opened the incident and respects current pauses. Subrules use the same device within ten minutes either side of the opening event.
- Browser checks run SQL on explicit request in a disposable worker. For rules with a complete demo branch they also replay that matcher, including paused rules, before sibling ranking. Unsaved results survive discussion updates and expire on other workspace changes. External checks run separately against an exported snapshot.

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

Ordinary checks use up to 2,000 retained submissions, including unmatched observations. The generated investigation recording and the ticket reporting period do not enter the comparison. A missing match is present only in SQL. An extra match is present only in the pipeline. Empty results provide no positive examples. A query error or absent implementation leaves that comparison unavailable.

Agreement applies to these inputs and the current evaluator. It cannot establish equivalence for unseen inputs, verify the prose, or reconstruct a past deployment's binaries or input stream. Compare boundary cases and representative data before publishing. Publication is a reviewer decision. The app allows publication without a passing comparison. The workbench records the active demo responder with each review action. It has no authenticated reviewer roles or enforced separation of duties.

## Review classification impact

Review shows saved changes to the family before you run a comparison. The first version shows its definitions.

Compare versions to estimate matching openings, critical classifications, automatic resolutions and distinct devices in the selected observations. Expand the affected groups to inspect new or removed openings, lost critical classifications and changes to automatic resolution. Inspect individual rows to see which rule wins. The preview uses reference SQL for each rule in both versions, including paused rules. A child needs a matching parent. Among matching leaves, severity wins, followed by depth and rule ID.

Incomplete checks leave the projection unavailable. An empty sample provides no positive evidence. These estimates omit manual overrides and later evidence. Engineering reports and local demo checks remain separate.
