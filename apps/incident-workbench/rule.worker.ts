import { runReferences } from "./rule-sql";
import { versions } from "./domain";
import { replayExample } from "./rule-examples";

import { Schema } from "effect";
import { ReferenceRequest } from "./worker-protocol";

const decode = Schema.decodeUnknownSync(ReferenceRequest);
self.onmessage = async (event: MessageEvent<unknown>) => {
  try {
    const data = decode(event.data);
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
