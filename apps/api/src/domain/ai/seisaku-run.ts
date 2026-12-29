import { SEISAKU_OUTPUT_SCHEMA, parseSeisakuInput, parseSeisakuOutput, renderSeisakuPrompt } from "@minori/contracts";

import { defineTextRun } from "./text-run.js";

export const SEISAKU_MAX_OUTPUT_TOKENS = 1024;

export const SEISAKU_RUN = defineTextRun({
  parseInput: parseSeisakuInput,
  renderPrompt: renderSeisakuPrompt,
  outputSchema: SEISAKU_OUTPUT_SCHEMA,
  parseOutput: parseSeisakuOutput,
  maxOutputTokens: SEISAKU_MAX_OUTPUT_TOKENS,
});
