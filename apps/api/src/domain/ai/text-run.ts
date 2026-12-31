import { readSearchedDraft, type SearchMode, type SearchSources, type SearchedDraftReader } from "@minori/contracts";

import type { FailedOutcomeCode } from "./outcome.js";
import {
  missingCapabilities,
  normalizeProviderResult,
  type JsonSchema,
  type ProviderAcceptanceUnknownCode,
  type ProviderAdapter,
  type ProviderCapability,
  type ProviderRefusalCode,
  type ProviderSearch,
} from "./provider.js";
import { searchPromptRules } from "./search-prompt.js";

export interface TextFeatureSearch<Input, Draft> {
  readonly mode: (input: Input) => SearchMode;
  readonly maxSearches: number;
  readonly confirmCited: SearchedDraftReader<Draft>["confirmCited"];
}

export interface TextFeatureDefinition<Input, Draft> {
  readonly parseInput: (body: unknown) =>
    | { readonly kind: "accepted"; readonly value: Input }
    | { readonly kind: "rejected" };
  readonly renderPrompt: (input: Input) => string;
  readonly outputSchema: JsonSchema;
  readonly parseOutput: (output: string) =>
    | { readonly kind: "draft"; readonly draft: Draft }
    | { readonly kind: "empty" }
    | { readonly kind: "schema_invalid" };
  readonly satisfiesConstraints: (draft: Draft, input: Input) => boolean;
  readonly maxOutputTokens: number;
  readonly search?: TextFeatureSearch<Input, Draft>;
}

export interface TextRunRequest {
  readonly runId: string;
  readonly body: unknown;
  readonly provider: ProviderAdapter;
}

export type TextRunResult<Draft> =
  | { readonly kind: "completed"; readonly draft: Draft; readonly sources?: SearchSources }
  | { readonly kind: "empty" }
  | { readonly kind: "refused"; readonly code: ProviderRefusalCode }
  | { readonly kind: "failed"; readonly code: FailedOutcomeCode }
  | { readonly kind: "acceptance_unknown"; readonly code: ProviderAcceptanceUnknownCode };

export interface TextFeature<Draft, Search extends ProviderSearch | null = ProviderSearch | null> {
  readonly maxOutputTokens: number;
  readonly search: Search;
  readonly acceptsInput: (body: unknown) => boolean;
  readonly execute: (request: TextRunRequest) => Promise<TextRunResult<Draft>>;
}

type SearchedTextFeatureDefinition<Input, Draft> = TextFeatureDefinition<Input, Draft> & { readonly search: TextFeatureSearch<Input, Draft> };
type UnsearchedTextFeatureDefinition<Input, Draft> = TextFeatureDefinition<Input, Draft> & { readonly search?: never };

export function defineTextFeature<Input, Draft>(definition: SearchedTextFeatureDefinition<Input, Draft>): TextFeature<Draft, ProviderSearch>;
export function defineTextFeature<Input, Draft>(definition: UnsearchedTextFeatureDefinition<Input, Draft>): TextFeature<Draft, null>;
export function defineTextFeature<Input, Draft>(definition: TextFeatureDefinition<Input, Draft>): TextFeature<Draft> {
  return {
    maxOutputTokens: definition.maxOutputTokens,
    search: definition.search === undefined ? null : { maxSearches: definition.search.maxSearches },
    acceptsInput: (body) => definition.parseInput(body).kind === "accepted",
    execute: (request) => executeTextRun(definition, request),
  };
}

function readOutput<Input, Draft>({ parseOutput, search }: TextFeatureDefinition<Input, Draft>, output: string, sources: SearchSources) {
  return search === undefined ? parseOutput(output) : readSearchedDraft({ output, sources }, { parseOutput, confirmCited: search.confirmCited });
}

async function executeTextRun<Input, Draft>(
  definition: TextFeatureDefinition<Input, Draft>,
  request: TextRunRequest,
): Promise<TextRunResult<Draft>> {
  const parsed = definition.parseInput(request.body);
  if (parsed.kind === "rejected") return { kind: "failed", code: "invalid_request" };
  const mode = definition.search?.mode(parsed.value) ?? "off";
  const search = definition.search === undefined || mode === "off" ? null : { maxSearches: definition.search.maxSearches };
  const required = new Set<ProviderCapability>(search === null ? ["text"] : ["text", "search"]);
  if (missingCapabilities(request.provider, required).length > 0) {
    return { kind: "failed", code: "unsupported_model" };
  }
  let raw: unknown;
  try {
    raw = await request.provider.execute({
      runId: request.runId,
      attemptNumber: 1,
      input: [definition.renderPrompt(parsed.value), ...(definition.search === undefined ? [] : searchPromptRules(mode, definition.search))].join("\n"),
      maxOutputTokens: definition.maxOutputTokens,
      outputSchema: definition.outputSchema,
      ...(search === null ? {} : { search }),
    });
  } catch {
    return { kind: "acceptance_unknown", code: "provider_execution_state_unknown" };
  }
  const result = normalizeProviderResult(raw);
  switch (result.kind) {
    case "succeeded": {
      const sources = search === null ? null : result.sources ?? null;
      if (mode === "on" && sources === null) return { kind: "failed", code: "missing_citation" };
      const output = readOutput(definition, result.output, sources);
      if (output.kind === "empty") return { kind: "empty" };
      if (output.kind !== "draft") return { kind: "failed", code: output.kind };
      return definition.satisfiesConstraints(output.draft, parsed.value)
        ? { kind: "completed", draft: output.draft, ...(definition.search === undefined ? {} : { sources }) }
        : { kind: "failed", code: "constraint_violation" };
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
      return { kind: "acceptance_unknown", code: result.errorCode };
    default: {
      const unreachable: never = result;
      return unreachable;
    }
  }
}
