import { runReferences } from "./rule-sql";
import { versions, type Workspace } from "./domain";
import { replayExample } from "./rule-examples";

self.onmessage = async ({
  data,
}: MessageEvent<{
  workspace: Workspace;
  id: string | null;
  baseline: number | null;
  exampleId?: number;
}>) => {
  try {
    const { workspace, id, baseline } = data;
    const before =
      id && baseline !== null
        ? versions(workspace, id).find((v) => v.number === baseline)
        : undefined;
    if (baseline !== null && !before)
      throw Error("Unknown comparison version.");
    const example =
      id && data.exampleId !== undefined
        ? replayExample(workspace, id, data.exampleId)
        : undefined;
    self.postMessage(
      await runReferences(
        example ? { ...workspace, samples: example.samples } : workspace,
        example?.ruleId ?? id,
        before?.rules,
      ),
    );
  } catch (error) {
    self.postMessage(String(error));
  }
};
