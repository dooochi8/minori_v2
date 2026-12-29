import { GEKI_OUTPUT_SCHEMA, gekiCastingIssues, parseGekiInput, parseGekiOutput, renderGekiPrompt } from "@minori/contracts";

import { defineTextRun } from "./text-run.js";

export const GEKI_MAX_OUTPUT_TOKENS = 8192;

export const GEKI_RUN = defineTextRun({
  parseInput: parseGekiInput,
  renderPrompt: renderGekiPrompt,
  outputSchema: GEKI_OUTPUT_SCHEMA,
  parseOutput: parseGekiOutput,
  satisfiesConstraints: (draft, input) => gekiCastingIssues(draft, input).length === 0,
  maxOutputTokens: GEKI_MAX_OUTPUT_TOKENS,
});
