import { YOUROKU_OUTPUT_SCHEMA, parseYourokuInput, parseYourokuOutput, renderYourokuPrompt } from "@minori/contracts";

import { defineTextRun } from "./text-run.js";

export const YOUROKU_MAX_OUTPUT_TOKENS = 1024;

export const YOUROKU_RUN = defineTextRun({
  parseInput: parseYourokuInput,
  renderPrompt: renderYourokuPrompt,
  outputSchema: YOUROKU_OUTPUT_SCHEMA,
  parseOutput: parseYourokuOutput,
  maxOutputTokens: YOUROKU_MAX_OUTPUT_TOKENS,
});
