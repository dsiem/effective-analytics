import { ruleLink } from "./rule-workspace";
import { Effect, Stream } from "effect";
import { Subscription } from "effect/ui";
import { exportFingerprint } from "./pipeline-export";
import { comparisonLabel, type PipelineCheck } from "./pipeline-evidence";
import { card, panelHeader, type H } from "@dsiem/workbench-ui";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import { versions, type FamilyVersion, type Workspace } from "./domain";
import { M, type Model, type Msg } from "./model";
import { date, field } from "./ui";

export function currentFingerprint(m: Model) {
  return m.fingerprint?.revision === m.snapshot.revision
    ? m.fingerprint.hash
    : undefined;
}

export function pipelineSubscriptions(m: Model) {
  const { revision, workspace } = m.snapshot;
  if (
    (!m.path.startsWith("rule/") && m.path !== "rules") ||
    !workspace.pipelineChecks?.length ||
    currentFingerprint(m) !== undefined
  )
    return [];
  return [
    Subscription.make("pipeline-fingerprint", String(revision), () =>
      Stream.fromEffect(
        Effect.tryPromise(() => exportFingerprint(workspace)).pipe(
          Effect.match({
            onSuccess: (hash) => M.Fingerprinted({ revision, hash }),
            onFailure: () => M.Fingerprinted({ revision, hash: "" }),
          }),
        ),
      ),
    ),
  ];
}

function resultsFor(w: Workspace, id: string) {
  return (w.pipelineChecks ?? []).flatMap((check) => {
    const rule = check.rules.find((r) => r.id === id);
    return rule ? [{ check, rule }] : [];
  });
}

function freshness(check: PipelineCheck, hash: string | undefined) {
  if (hash === undefined) return "Checking snapshot";
  if (!hash) return "Snapshot unavailable";
  return hash === check.snapshotSha256 ? "Current snapshot" : "Older snapshot";
}

function matchesReport(
  report: NonNullable<Workspace["implementations"]>[number],
  check: PipelineCheck,
  version: number,
) {
  return (
    report.version === version &&
    report.release?.pipeline === check.job &&
    report.release.revision === check.revision
  );
}

export function handoff(
  w: Workspace,
  id: string,
  history: readonly FamilyVersion[],
  hash?: string,
) {
  const published = history.findLast((v) => v.published);
  const rule = published?.rules.find((r) => r.id === id);
  const target = rule?.referenceSql ? published?.number : undefined;
  const last = w.implementations?.findLast((r) => r.id === id);
  const current = last?.release ? last : undefined;
  const pending = !!target && current?.version !== target;
  const label = current
    ? `Reported v${current.version}`
    : target
      ? "Awaiting report"
      : "No handoff";
  const lastCheck = resultsFor(w, id)[0];
  const verification =
    lastCheck && lastCheck.rule.familyVersion === target
      ? [
          lastCheck.check.snapshotSha256 === hash
            ? comparisonLabel(lastCheck.rule)
            : freshness(lastCheck.check, hash),
          [
            `v${target}`,
            lastCheck.check.job,
            lastCheck.check.revision,
            current &&
            !matchesReport(
              current,
              lastCheck.check,
              lastCheck.rule.familyVersion,
            )
              ? "Different reported release"
              : "",
          ]
            .filter(Boolean)
            .join(" · "),
        ]
      : undefined;
  return {
    verification,
    rule,
    published: rule ? published?.number : undefined,
    target,
    current,
    pending,
    label,
  };
}

function reference(h: H<Msg>, value: string) {
  return /^https?:\/\//i.test(value) && URL.canParse(value)
    ? h.a
        .attr("href", value)
        .attr("target", "_blank")
        .attr("rel", "noopener noreferrer")
        .children(value)
    : value;
}

function checkHistory(
  h: H<Msg>,
  m: Model,
  id: string,
  delivery: ReturnType<typeof handoff>,
) {
  const results = resultsFor(m.snapshot.workspace, id);
  if (!results.length) return null;
  const reported = delivery.current;
  return card(h, [
    panelHeader(h, {
      title: "Imported checks",
      description:
        "These results describe one replay. Job names and revisions are supplied by the engineer. The workbench cannot authenticate a run or confirm deployment.",
    }),
    ...results.map(({ check, rule }) =>
      h.section
        .class("ir-history-entry")
        .children(
          h.strong.children(
            `${freshness(check, currentFingerprint(m))} · ${rule.familyId} v${rule.familyVersion}`,
          ),
          h.p.children(
            check.job,
            " · ",
            check.revision,
            " · imported ",
            date(check.at),
          ),
          reported?.release &&
            h.p
              .class("wb-caption")
              .children(
                matchesReport(reported, check, rule.familyVersion)
                  ? "Job, revision and family version match the last release report."
                  : "Job, revision or family version differs from the last release report.",
              ),
          h.p.children(comparisonLabel(rule)),
          rule.error !== null
            ? h.p.children(rule.error)
            : [
                rule.missing.length > 0 &&
                  h.p.children(
                    "Missing opening IDs · ",
                    rule.missing.join(", "),
                  ),
                rule.extra.length > 0 &&
                  h.p.children("Extra opening IDs · ", rule.extra.join(", ")),
              ],
          h.details.children(
            h.summary.children(
              `${check.rules.length} of ${check.exportedRules} exported rules · ${check.observations} observations`,
            ),
            h.p.children(
              "Snapshot SHA-256 · ",
              h.code.children(check.snapshotSha256),
            ),
            h.p.children(
              "Only the listed rules were checked. Opening IDs refer to this snapshot.",
            ),
            ...check.rules.map((r) =>
              h.p.children(
                h.a
                  .attr(
                    "href",
                    ruleLink(m.filters, { id: r.id, view: "pipeline" }),
                  )
                  .children(r.id),
                ` · ${r.familyId} v${r.familyVersion} · ${comparisonLabel(r)}`,
              ),
            ),
            rule.reference.length > 0 &&
              h.p.children(
                "Reference opening IDs · ",
                rule.reference.join(", "),
              ),
          ),
        ),
    ),
  ]);
}

export function pipelinePanel(h: H<Msg>, m: Model, id: string) {
  const w = m.snapshot.workspace;
  const history = versions(w, id);
  const delivery = handoff(w, id, history);
  const { rule, target, current, pending } = delivery;
  const records = (w.implementations ?? [])
    .filter((r) => r.id === id)
    .reverse();
  const form = m.releaseForm ?? {
    version: target ?? 0,
    reports: records.length,
    engineer: "",
    pipeline: "",
    revision: "",
    evidence: "",
  };
  const input = (
    key: "engineer" | "pipeline" | "revision" | "evidence",
    label: string,
    placeholder: string,
  ) =>
    field(
      h,
      label,
      h.input
        .class("wb-input")
        .attr("placeholder", placeholder)
        .value(form[key])
        .on("input", (e) =>
          M.ReleaseInput({ form: { ...form, [key]: e.value } }),
        ),
    );
  const showForm = !current || pending || !!m.releaseForm;
  const previous = current ? records.slice(1) : records;
  const stale =
    form.version !== (target ?? 0) || form.reports !== records.length;
  const { engineer, version, pipeline, revision, evidence } = form;
  const release = { pipeline, revision, evidence };
  const record = () =>
    M.Save({
      change: { kind: "implementation", id, version, engineer, release },
    });
  return h.div.class("ir-definition-layout ir-pipeline").children(
    h.div.children(
      card(h, [
        panelHeader(h, {
          title: target
            ? `Engineering handoff · v${target}`
            : "Engineering handoff",
          description: !target
            ? "Publish a version with reference SQL to make it available to engineering."
            : pending
              ? "Awaiting an implementation report for this published version."
              : "An engineer has reported this version in a pipeline.",
        }),
        !!target &&
          rule &&
          h.div
            .class("ir-step")
            .children(
              target !== history.at(-1)?.number &&
                h.p
                  .class("wb-caption")
                  .children(
                    `The latest draft is v${history.at(-1)?.number}. This handoff uses the published definition below.`,
                  ),
              h.p.class("ir-prose").children(rule.description),
              h.pre.children(rule.referenceSql),
              h.p
                .class("wb-caption")
                .children(
                  "Rule ID · ",
                  h.code.children(id),
                  "   /   ",
                  rule.severity,
                  " · ",
                  rule.autoResolve ?? "Manual triage",
                ),
            ),
      ]),
      checkHistory(h, m, id, delivery),
      !!target &&
        card(h, [
          panelHeader(h, {
            title: "Test outside the workbench",
            description:
              "Replay the snapshot in your job, run the checker and paste its output. Importing saves results for every included rule. Release reports stay separate.",
          }),
          h.div.class("ir-step").children(
            button(h, {
              label: "Download test snapshot",
              onClick: M.ExportRules(),
            }),
            h.p
              .class("wb-caption")
              .children(
                "The snapshot includes retained telemetry and all published rules with reference SQL.",
              ),
            h.details.children(
              h.summary.children("How to compare results"),
              h.p.children(
                "From apps/incident-workbench, use the checker described in PIPELINE.md. Supply the SHA-256 hash of the downloaded file and the IDs your job returned for each rule. Omit the rule filter to check the entire export.",
              ),
              h.p.children(
                "Example actual.json for a job that found no matches for this rule",
              ),
              h.pre.children(
                JSON.stringify(
                  {
                    snapshotSha256: "<file hash>",
                    rules: [{ id, matches: [] }],
                  },
                  null,
                  2,
                ),
              ),
              h.pre.children(
                "node --import tsx pipeline-check.ts snapshot.json actual.json --rule " +
                  id +
                  " --job my-job --revision build-42",
              ),
            ),
            field(
              h,
              "Checker result JSON",
              h.textarea
                .class("wb-input")
                .attr("rows", "4")
                .attr(
                  "placeholder",
                  "Paste output from pipeline-check.ts with --job and --revision",
                )
                .value(m.checkerJson)
                .on("input", (e) => M.CheckerInput({ json: e.value })),
            ),
            button(h, {
              label: "Import checker results",
              disabled: m.saving || !m.checkerJson.trim(),
              onClick: M.Save({
                change: { kind: "pipelineCheck", id, json: m.checkerJson },
              }),
            }),
          ),
        ]),
      previous.length > 0 &&
        card(h, [
          panelHeader(h, {
            title: "Implementation history",
            description:
              "Engineers report releases here. The workbench does not monitor deployments or validate linked evidence.",
          }),
          ...previous.map((r) =>
            h.section
              .class("ir-history-entry")
              .children(
                h.strong.children(
                  r.release
                    ? `v${r.version} · ${r.release.revision}`
                    : `v${r.version} withdrawn`,
                ),
                r.release && h.div.children(reference(h, r.release.pipeline)),
                h.p.children(r.engineer, " · ", date(r.at)),
                r.release &&
                  h.p.children(
                    r.release.evidence
                      ? ["Test evidence · ", reference(h, r.release.evidence)]
                      : "No test evidence supplied",
                  ),
              ),
          ),
        ]),
    ),
    (!!target || current) &&
      card(h, [
        panelHeader(h, {
          title: showForm ? "Record implementation" : "Reported implementation",
          description: showForm
            ? "Record the release that implements this rule."
            : "An engineer supplied this report. The workbench does not monitor the job.",
        }),
        h.div.class("ir-release").children(
          current?.release &&
            h.div
              .class("ir-current")
              .children(
                h.strong.children(`Last reported · v${current.version}`),
                h.div.children(reference(h, current.release.pipeline)),
                h.p
                  .class("wb-caption")
                  .children(
                    current.release.revision,
                    " · ",
                    current.engineer,
                    " · ",
                    date(current.at),
                  ),
                h.p.children(
                  current.release.evidence
                    ? [
                        "Test evidence · ",
                        reference(h, current.release.evidence),
                      ]
                    : "No test evidence supplied",
                ),
              ),
          !showForm
            ? button(h, {
                label: "Update report",
                onClick: M.ReleaseInput({
                  form: { ...form, pipeline: current?.release?.pipeline ?? "" },
                }),
              })
            : h.div.class("ir-release-fields").children(
                input("engineer", "Engineer name", "Your name"),
                !!target &&
                  input("pipeline", "Pipeline or job", "Job name or URL"),
                !!target &&
                  input(
                    "revision",
                    "Deployed revision",
                    "Release, build or commit",
                  ),
                !!target &&
                  input(
                    "evidence",
                    "Test evidence (optional)",
                    "Run URL or comparison notes",
                  ),
                stale &&
                  h.div.attr("role", "alert").children(
                    "The handoff or implementation report changed. Check the new handoff before starting again.",
                    button(h, {
                      label: "Reset form",
                      onClick: M.ReleaseInput({ form: null }),
                    }),
                  ),
                !!target &&
                  button(h, {
                    label: `Mark v${target} implemented`,
                    variant: "primary",
                    disabled:
                      m.saving ||
                      stale ||
                      !engineer.trim() ||
                      !release.pipeline.trim() ||
                      !release.revision.trim(),
                    onClick: record(),
                  }),
                current &&
                  !pending &&
                  button(h, {
                    label: "Cancel",
                    disabled: m.saving,
                    onClick: M.ReleaseInput({ form: null }),
                  }),
                current &&
                  h.details.children(
                    h.summary.children("Withdraw last report"),
                    h.p
                      .class("wb-caption")
                      .children(
                        "Enter your name above. This keeps the history and leaves the external job untouched.",
                      ),
                    button(h, {
                      label: `Withdraw v${current.version} report`,
                      disabled: m.saving || stale || !engineer.trim(),
                      onClick: M.Save({
                        change: {
                          kind: "implementation",
                          id,
                          version: current.version,
                          engineer,
                          release: null,
                        },
                      }),
                    }),
                  ),
              ),
        ),
      ]),
  );
}
