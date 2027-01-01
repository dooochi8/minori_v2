import { confirmEhonBooks, EHON_OUTPUT_SCHEMA, parseEhonInput, parseEhonOutput, renderEhonPrompt } from "@minori/contracts";

import { defineTextFeature } from "./text-run.js";

export const EHON_FEATURE = defineTextFeature({
  parseInput: parseEhonInput,
  renderPrompt: renderEhonPrompt,
  outputSchema: EHON_OUTPUT_SCHEMA,
  parseOutput: parseEhonOutput,
  satisfiesConstraints: () => true,
  maxOutputTokens: 2048,
  search: { mode: () => "on", maxSearches: 3, confirmCited: confirmEhonBooks },
});
