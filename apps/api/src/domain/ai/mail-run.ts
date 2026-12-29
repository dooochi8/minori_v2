import { MAIL_OUTPUT_SCHEMA, parseMailInput, parseMailOutput, renderMailPrompt } from "@minori/contracts";

import { defineTextFeature } from "./text-run.js";

export const MAIL_FEATURE = defineTextFeature({
  parseInput: parseMailInput,
  renderPrompt: renderMailPrompt,
  outputSchema: MAIL_OUTPUT_SCHEMA,
  parseOutput: parseMailOutput,
  satisfiesConstraints: () => true,
  maxOutputTokens: 1024,
});
