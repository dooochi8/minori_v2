import { GEKI_OUTPUT_SCHEMA, gekiCastingIssues, parseGekiInput, parseGekiOutput, renderGekiPrompt } from "@minori/contracts";

import { defineTextFeature } from "./text-run.js";

export const GEKI_FEATURE = defineTextFeature({
  parseInput: parseGekiInput,
  renderPrompt: renderGekiPrompt,
  outputSchema: GEKI_OUTPUT_SCHEMA,
  parseOutput: parseGekiOutput,
  satisfiesConstraints: (draft, input) => gekiCastingIssues(draft, input).length === 0,
  maxOutputTokens: 8192,
});
