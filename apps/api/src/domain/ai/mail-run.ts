import {
  parseMailInput,
  parseMailOutput,
  renderMailPrompt,
  type MailReplyDraft,
} from "@minori/contracts";

import type { FailedOutcomeCode } from "./outcome.js";
import type {
  ProviderAcceptanceUnknownCode,
  ProviderAdapter,
  ProviderRefusalCode,
} from "./provider.js";

export const MAIL_REPLY_MAX_OUTPUT_TOKENS = 1024;

export type MailReplyRun =
  | { readonly kind: "completed"; readonly draft: MailReplyDraft }
  | { readonly kind: "empty" }
  | { readonly kind: "refused"; readonly code: ProviderRefusalCode }
  | {
      readonly kind: "failed";
      readonly code: FailedOutcomeCode | ProviderAcceptanceUnknownCode;
    };

export async function executeMailReply(input: {
  readonly runId: string;
  readonly body: unknown;
  readonly provider: ProviderAdapter;
}): Promise<MailReplyRun> {
  const parsed = parseMailInput(input.body);
  if (parsed.kind === "rejected") return { kind: "failed", code: "invalid_request" };
  const result = await input.provider.execute({
    runId: input.runId,
    attemptNumber: 1,
    input: renderMailPrompt(parsed.value),
    maxOutputTokens: MAIL_REPLY_MAX_OUTPUT_TOKENS,
  });
  switch (result.kind) {
    case "succeeded": {
      const output = parseMailOutput(result.output);
      if (output.kind === "draft") return { kind: "completed", draft: output.draft };
      if (output.kind === "empty") return { kind: "empty" };
      return { kind: "failed", code: "schema_invalid" };
    }
    case "refused":
      return { kind: "refused", code: result.refusalCode };
    case "repairable_failure":
      return result.reason === "empty_output"
        ? { kind: "empty" }
        : { kind: "failed", code: result.reason };
    case "permanent_failure":
      return { kind: "failed", code: result.errorCode };
    case "acceptance_unknown":
      return { kind: "failed", code: result.errorCode };
    default: {
      const unreachable: never = result;
      return unreachable;
    }
  }
}
