import { KOTOBA_OUTPUT_SCHEMA, parseKotobaInput, parseKotobaOutput, renderKotobaPrompt } from "@minori/contracts";

import { defineTextFeature } from "./text-run.js";

export const KOTOBA_FEATURE = defineTextFeature({
  parseInput: parseKotobaInput,
  renderPrompt: renderKotobaPrompt,
  outputSchema: KOTOBA_OUTPUT_SCHEMA,
  parseOutput: parseKotobaOutput,
  satisfiesConstraints: () => true,
  maxOutputTokens: 1024,
});
