import { MAIL_OUTPUT_SCHEMA, parseMailInput, parseMailOutput, renderMailPrompt } from "@minori/contracts";

import { defineTextRun } from "./text-run.js";

export const MAIL_REPLY_MAX_OUTPUT_TOKENS = 1024;

export const MAIL_RUN = defineTextRun({
  parseInput: parseMailInput,
  renderPrompt: renderMailPrompt,
  outputSchema: MAIL_OUTPUT_SCHEMA,
  parseOutput: parseMailOutput,
  maxOutputTokens: MAIL_REPLY_MAX_OUTPUT_TOKENS,
});
