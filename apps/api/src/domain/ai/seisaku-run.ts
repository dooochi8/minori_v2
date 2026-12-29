import { SEISAKU_OUTPUT_SCHEMA, parseSeisakuInput, parseSeisakuOutput, renderSeisakuPrompt } from "@minori/contracts";

import { defineTextFeature } from "./text-run.js";

export const SEISAKU_FEATURE = defineTextFeature({
  parseInput: parseSeisakuInput,
  renderPrompt: renderSeisakuPrompt,
  outputSchema: SEISAKU_OUTPUT_SCHEMA,
  parseOutput: parseSeisakuOutput,
  satisfiesConstraints: () => true,
  maxOutputTokens: 1024,
});
