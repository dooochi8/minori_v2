import { HATTATSU_OUTPUT_SCHEMA, hattatsuDraftIssues, parseHattatsuInput, parseHattatsuOutput, renderHattatsuPrompt } from "@minori/contracts";

import { defineTextFeature } from "./text-run.js";

export const HATTATSU_FEATURE = defineTextFeature({
  parseInput: parseHattatsuInput,
  renderPrompt: renderHattatsuPrompt,
  outputSchema: HATTATSU_OUTPUT_SCHEMA,
  parseOutput: parseHattatsuOutput,
  satisfiesConstraints: (draft) => hattatsuDraftIssues(draft).length === 0,
  maxOutputTokens: 3072,
});
