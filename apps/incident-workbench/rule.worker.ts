import { runReferences } from "./rule-sql";
import { versions, type Workspace } from "./domain";

self.onmessage = async ({
  data,
}: MessageEvent<{
  workspace: Workspace;
  id: string | null;
  baseline: number | null;
}>) => {
  try {
    const { workspace, id, baseline } = data;
    const before =
      id && baseline !== null
        ? versions(workspace, id).find((v) => v.number === baseline)
        : undefined;
    if (baseline !== null && !before)
      throw Error("Unknown comparison version.");
    self.postMessage(await runReferences(workspace, id, before?.rules));
  } catch (error) {
    self.postMessage(String(error));
  }
};
