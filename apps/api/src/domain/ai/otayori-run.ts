import { OTAYORI_OUTPUT_SCHEMA, parseOtayoriInput, parseOtayoriOutput, renderOtayoriPrompt } from "@minori/contracts";

import { defineTextFeature } from "./text-run.js";

export const OTAYORI_FEATURE = defineTextFeature({
  parseInput: parseOtayoriInput,
  renderPrompt: renderOtayoriPrompt,
  outputSchema: OTAYORI_OUTPUT_SCHEMA,
  parseOutput: parseOtayoriOutput,
  satisfiesConstraints: () => true,
  maxOutputTokens: 2048,
});
