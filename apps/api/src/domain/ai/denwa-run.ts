import { DENWA_OUTPUT_SCHEMA, parseDenwaInput, parseDenwaOutput, renderDenwaPrompt } from "@minori/contracts";

import { defineTextFeature } from "./text-run.js";

export const DENWA_FEATURE = defineTextFeature({
  parseInput: parseDenwaInput,
  renderPrompt: renderDenwaPrompt,
  outputSchema: DENWA_OUTPUT_SCHEMA,
  parseOutput: parseDenwaOutput,
  satisfiesConstraints: () => true,
  maxOutputTokens: 3072,
});
