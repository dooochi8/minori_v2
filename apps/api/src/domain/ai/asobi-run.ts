import { ASOBI_OUTPUT_SCHEMA, parseAsobiInput, parseAsobiOutput, renderAsobiPrompt } from "@minori/contracts";

import { defineTextFeature } from "./text-run.js";

export const ASOBI_FEATURE = defineTextFeature({
  parseInput: parseAsobiInput,
  renderPrompt: renderAsobiPrompt,
  outputSchema: ASOBI_OUTPUT_SCHEMA,
  parseOutput: parseAsobiOutput,
  satisfiesConstraints: () => true,
  maxOutputTokens: 3072,
});
