import { isRecord, webSourceUrl, type WebSource } from "@minori/contracts";

import type { ProviderSearch } from "./provider.js";

export const CLAUDE_SEARCH_POLICY = {
  toolVersion: "web_search_20250305",
  timeZone: "Asia/Tokyo",
  maxResultTokensPerSearch: 20_000,
  maxToolTokens: 1_024,
  maxContinuations: 2,
} as const;

const TITLE_MAX_LENGTH = 300;
const IGNORED_BLOCKS = new Set(["thinking", "redacted_thinking"]);

export interface ClaudeSearchTool {
  readonly type: typeof CLAUDE_SEARCH_POLICY.toolVersion;
  readonly name: "web_search";
  readonly max_uses: number;
  readonly user_location: { readonly type: "approximate"; readonly timezone: typeof CLAUDE_SEARCH_POLICY.timeZone };
}

export function claudeSearchTool({ maxSearches }: ProviderSearch): ClaudeSearchTool {
  return {
    type: CLAUDE_SEARCH_POLICY.toolVersion,
    name: "web_search",
    max_uses: maxSearches,
    user_location: { type: "approximate", timezone: CLAUDE_SEARCH_POLICY.timeZone },
  };
}

export type ClaudeSearchState =
  | { readonly kind: "not_searched" }
  | { readonly kind: "failed" }
  | { readonly kind: "searched"; readonly sources: readonly WebSource[] };

export interface ClaudeTurn {
  readonly answers: readonly string[];
  readonly search: ClaudeSearchState;
}

interface FoundSource {
  readonly url: string;
  readonly title: string;
  readonly citedTexts: Set<string>;
}

function collectResults(results: readonly unknown[], found: Map<string, FoundSource>): boolean {
  for (const result of results) {
    if (!isRecord(result) || result.type !== "web_search_result") return false;
    const url = webSourceUrl(result.url);
    if (url === null || found.has(url)) continue;
    const title = typeof result.title === "string" ? [...result.title.trim()].slice(0, TITLE_MAX_LENGTH).join("") : "";
    found.set(url, { url, title: title || url, citedTexts: new Set() });
  }
  return true;
}

function collectCitations(citations: unknown, found: ReadonlyMap<string, FoundSource>): void {
  if (!Array.isArray(citations)) return;
  for (const citation of citations) {
    if (!isRecord(citation) || citation.type !== "web_search_result_location" || typeof citation.cited_text !== "string") continue;
    const url = webSourceUrl(citation.url);
    if (url !== null) found.get(url)?.citedTexts.add(citation.cited_text);
  }
}

export function readClaudeTurn(content: readonly unknown[], { searching, retrievedAt }: { readonly searching: boolean; readonly retrievedAt: string }): ClaudeTurn | null {
  const found = new Map<string, FoundSource>();
  const searches = new Set<unknown>();
  let succeeded = false;
  let answers: string[] = [];
  for (const block of content) {
    if (!isRecord(block) || typeof block.type !== "string") return null;
    if (IGNORED_BLOCKS.has(block.type)) continue;
    if (block.type === "text" && typeof block.text === "string") {
      answers.push(block.text);
      collectCitations(block.citations, found);
    } else if (searching && block.type === "server_tool_use" && block.name === "web_search" && typeof block.id === "string") {
      searches.add(block.id);
    } else if (searching && block.type === "web_search_tool_result" && searches.has(block.tool_use_id)) {
      answers = [];
      if (Array.isArray(block.content)) {
        if (!collectResults(block.content, found)) return null;
        succeeded = true;
      } else if (!isRecord(block.content) || block.content.type !== "web_search_tool_result_error") return null;
    } else return null;
  }
  if (searches.size === 0) return { answers, search: { kind: "not_searched" } };
  if (!succeeded) return { answers, search: { kind: "failed" } };
  const sources = [...found.values()].map(({ url, title, citedTexts }): WebSource => ({ url, title, retrieved_at: retrievedAt, cited_texts: [...citedTexts] }));
  return { answers, search: { kind: "searched", sources } };
}

const SEARCH_DISABLED_MESSAGE = /web[ _]search\b.*\bnot enabled\b/iu;

export function searchIsDisabled({ type, message }: Readonly<Record<string, unknown>>): boolean {
  return type === "invalid_request_error" && typeof message === "string" && SEARCH_DISABLED_MESSAGE.test(message);
}
