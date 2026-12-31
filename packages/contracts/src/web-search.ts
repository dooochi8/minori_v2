import { hasExactKeys, isRecord } from "./record.js";
import { isUtcTimestamp } from "./wire.js";

export const SEARCH_MODES = ["auto", "on", "off"] as const;
export type SearchMode = (typeof SEARCH_MODES)[number];
export const DEFAULT_SEARCH_MODE: SearchMode = "auto";

export const WEB_SOURCE_URL_MAX_LENGTH = 2_048;

export interface WebSource {
  readonly url: string;
  readonly title: string;
  readonly retrieved_at: string;
  readonly cited_texts: readonly string[];
}

export type SearchSources = readonly WebSource[] | null;

export interface SearchedOutput {
  readonly output: string;
  readonly sources: SearchSources;
}

type UnreadableDraft = { readonly kind: "empty" } | { readonly kind: "schema_invalid" };

export interface SearchedDraftReader<Draft> {
  readonly parseOutput: (output: string) => { readonly kind: "draft"; readonly draft: Draft } | UnreadableDraft;
  readonly keepCited?: (draft: Draft, sourceOf: (cited: string) => WebSource | null) => Draft | null;
  readonly mapCitedUrls: (draft: Draft, storedUrl: (cited: string) => string) => Draft;
}

export type SearchedDraftParse<Draft> =
  | { readonly kind: "draft"; readonly draft: Draft; readonly sources: SearchSources }
  | { readonly kind: "missing_citation" }
  | UnreadableDraft;

export function webSourceUrl(value: unknown): string | null {
  if (typeof value !== "string" || !URL.canParse(value)) return null;
  const { protocol, username, password, href } = new URL(value);
  const linkable = (protocol === "https:" || protocol === "http:") && username === "" && password === "";
  return linkable && href.length <= WEB_SOURCE_URL_MAX_LENGTH ? href : null;
}

function parseWebSource(value: unknown): WebSource | null {
  if (!isRecord(value) || !hasExactKeys(value, ["url", "title", "retrieved_at", "cited_texts"])) return null;
  const { url: storedUrl, title, retrieved_at: retrievedAt, cited_texts: citedTexts } = value;
  const url = webSourceUrl(storedUrl);
  if (url === null || url !== storedUrl || typeof title !== "string" || title.trim().length === 0 || !isUtcTimestamp(retrievedAt)) return null;
  if (!Array.isArray(citedTexts) || !citedTexts.every((text) => typeof text === "string")) return null;
  return { url, title, retrieved_at: retrievedAt, cited_texts: citedTexts };
}

export function parseWebSources(value: unknown): readonly WebSource[] | null {
  if (!Array.isArray(value)) return null;
  const sources = value.map(parseWebSource).filter((source) => source !== null);
  return sources.length === value.length && new Set(sources.map(({ url }) => url)).size === sources.length ? sources : null;
}

export function encodeSearchedOutput({ output, sources }: SearchedOutput): string {
  return JSON.stringify({ output, sources });
}

export function decodeSearchedOutput(content: string): SearchedOutput | null {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    return null;
  }
  if (!isRecord(value) || !hasExactKeys(value, ["output", "sources"]) || typeof value.output !== "string") return null;
  if (value.sources === null) return { output: value.output, sources: null };
  const sources = parseWebSources(value.sources);
  return sources === null ? null : { output: value.output, sources };
}

export function readSearchedDraft<Draft>(
  { output, sources }: SearchedOutput,
  { parseOutput, keepCited, mapCitedUrls }: SearchedDraftReader<Draft>,
): SearchedDraftParse<Draft> {
  const parsed = parseOutput(output);
  if (parsed.kind !== "draft") return parsed;
  const sourceOf = (cited: string): WebSource | null => {
    const url = webSourceUrl(cited);
    return sources?.find((source) => source.url === url) ?? null;
  };
  const kept = keepCited === undefined ? parsed.draft : keepCited(parsed.draft, sourceOf);
  if (kept === null) return { kind: "missing_citation" };
  const missing: string[] = [];
  const draft = mapCitedUrls(kept, (cited) => {
    const source = sourceOf(cited);
    if (source !== null) return source.url;
    missing.push(cited);
    return cited;
  });
  return missing.length === 0 ? { kind: "draft", draft, sources } : { kind: "missing_citation" };
}
