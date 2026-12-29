import { YOUROKU_OUTPUT_SCHEMA, parseYourokuInput, parseYourokuOutput, renderYourokuPrompt } from "@minori/contracts";

import { defineTextFeature } from "./text-run.js";

export const YOUROKU_FEATURE = defineTextFeature({
  parseInput: parseYourokuInput,
  renderPrompt: renderYourokuPrompt,
  outputSchema: YOUROKU_OUTPUT_SCHEMA,
  parseOutput: parseYourokuOutput,
  satisfiesConstraints: () => true,
  maxOutputTokens: 1024,
});
