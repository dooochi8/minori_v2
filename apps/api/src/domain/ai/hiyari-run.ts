import { HIYARI_OUTPUT_SCHEMA, parseHiyariInput, parseHiyariOutput, renderHiyariPrompt } from "@minori/contracts";

import { defineTextFeature } from "./text-run.js";

export const HIYARI_FEATURE = defineTextFeature({
  parseInput: parseHiyariInput,
  renderPrompt: renderHiyariPrompt,
  outputSchema: HIYARI_OUTPUT_SCHEMA,
  parseOutput: parseHiyariOutput,
  satisfiesConstraints: () => true,
  maxOutputTokens: 3072,
});
