import { TEXT_HTTP_MAX_BYTES } from "@minori/contracts";

import type { AiRunRequest } from "../ai-results/model.js";
import { textResultView, type TextResultSection } from "../text-result/model.js";
import {
  createOrganizationHttp,
  parseTextSnapshot,
  pathSegment,
  TextClientError,
  type OrganizationScope,
  type TextSnapshot,
} from "../text-generation/client.js";

export const SHARED_ARTIFACT_PAGE_SIZE = 20;

export type SharedArtifactError = "unauthorized" | "forbidden" | "not_found" | "unavailable" | "invalid";

export type SharedArtifactResult<T> =
  | Readonly<{ kind: "ready"; value: T }>
  | Readonly<{ kind: "error"; reason: SharedArtifactError }>;

export interface SharedArtifactPage {
  readonly organizationId: string;
  readonly userId: string;
  readonly items: readonly TextSnapshot[];
  readonly nextCursor: string | null;
}

export type SharedArtifactRevokeResult =
  | Readonly<{ kind: "revoked" }>
  | Readonly<{ kind: "error"; reason: SharedArtifactError | "conflict" | "unknown" }>;

function readError(reason: unknown): SharedArtifactError {
  if (!(reason instanceof TextClientError)) return "invalid";
  switch (reason.code) {
    case "unauthorized":
    case "forbidden":
    case "not_found":
    case "unavailable":
      return reason.code;
    default:
      return "invalid";
  }
}

function isAbort(reason: unknown): boolean {
  return reason instanceof DOMException && reason.name === "AbortError";
}

function activeSnapshot(value: unknown, organizationId: string): TextSnapshot | null {
  const snapshot = parseTextSnapshot(value, organizationId);
  return snapshot?.status === "active" ? snapshot : null;
}

export function parseSharedArtifactPage(value: unknown, scope: OrganizationScope): SharedArtifactPage | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  if (!("items" in value) || !Array.isArray(value.items) || value.items.length > SHARED_ARTIFACT_PAGE_SIZE) return null;
  if (!("next_cursor" in value) || (value.next_cursor !== null && (typeof value.next_cursor !== "string" || !/^[A-Za-z0-9_-]{1,512}$/u.test(value.next_cursor)))) return null;
  const items: TextSnapshot[] = [];
  for (const item of value.items) {
    const snapshot = activeSnapshot(item, scope.organizationId);
    if (snapshot === null) return null;
    items.push(snapshot);
  }
  return { organizationId: scope.organizationId, userId: scope.userId, items, nextCursor: value.next_cursor };
}

export async function fetchSharedArtifactPage(
  request: AiRunRequest,
  scope: OrganizationScope,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<SharedArtifactResult<SharedArtifactPage>> {
  const { http } = createOrganizationHttp(scope, request);
  try {
    const query = cursor === null ? "" : `?cursor=${encodeURIComponent(cursor)}`;
    const body = await http(`/organizations/${pathSegment(scope.organizationId)}/shared-artifacts${query}`, "GET", undefined, undefined, signal, TEXT_HTTP_MAX_BYTES * SHARED_ARTIFACT_PAGE_SIZE);
    const page = parseSharedArtifactPage(body, scope);
    return page === null ? { kind: "error", reason: "invalid" } : { kind: "ready", value: page };
  } catch (reason) {
    if (isAbort(reason)) throw reason;
    return { kind: "error", reason: readError(reason) };
  }
}

export async function fetchSharedArtifact(
  request: AiRunRequest,
  scope: OrganizationScope,
  shareId: string,
  signal?: AbortSignal,
): Promise<SharedArtifactResult<TextSnapshot>> {
  const { http } = createOrganizationHttp(scope, request);
  try {
    const body = await http(`/shared-artifacts/${pathSegment(shareId)}`, "GET", undefined, undefined, signal);
    const snapshot = activeSnapshot(body, scope.organizationId);
    return snapshot === null || snapshot.id !== shareId ? { kind: "error", reason: "invalid" } : { kind: "ready", value: snapshot };
  } catch (reason) {
    if (isAbort(reason)) throw reason;
    return { kind: "error", reason: readError(reason) };
  }
}

export async function revokeSharedArtifact(
  request: AiRunRequest,
  scope: OrganizationScope,
  shareId: string,
  idempotencyKey: string,
  signal?: AbortSignal,
): Promise<SharedArtifactRevokeResult> {
  const { http } = createOrganizationHttp(scope, request);
  try {
    const body = await http(`/shared-artifacts/${pathSegment(shareId)}`, "DELETE", {}, idempotencyKey, signal);
    const snapshot = parseTextSnapshot(body, scope.organizationId);
    return snapshot?.id === shareId && snapshot.status === "revoked" ? { kind: "revoked" } : { kind: "error", reason: "unknown" };
  } catch (reason) {
    if (isAbort(reason)) throw reason;
    if (reason instanceof TextClientError && (reason.code === "conflict" || reason.code === "unknown")) return { kind: "error", reason: reason.code };
    return { kind: "error", reason: readError(reason) };
  }
}

export function sharedArtifactAuthorLabel(author: TextSnapshot["author_display"]): string {
  switch (author.kind) {
    case "left": return "退園済み";
    case "deleted": return "退会済み";
    case "active": return author.name?.trim() || "名前未設定";
  }
}

export function sharedArtifactVisibilityLabel(visibility: TextSnapshot["visibility"]): string {
  return visibility === "organization" ? "園全員" : "owner・admin限定";
}

export function sharedArtifactSections(snapshot: TextSnapshot): readonly TextResultSection[] | null {
  if (snapshot.content === null) return null;
  const view = textResultView(snapshot.feature_id, snapshot.content);
  return view.kind === "sections" ? view.sections : null;
}

export function sharedArtifactTitle(snapshot: TextSnapshot): string | null {
  const first = sharedArtifactSections(snapshot)?.[0]?.value.trim();
  if (!first) return null;
  const line = first.split("\n", 1)[0] ?? "";
  return [...line].length > 40 ? `${[...line].slice(0, 40).join("")}…` : line;
}

export function sharedArtifactCopyText(sections: readonly TextResultSection[], field?: string): string {
  const chosen = field === undefined ? sections : sections.filter((section) => section.field === field);
  return chosen.map((section) => section.value).join("\n\n");
}

export function formatSharedAt(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "共有日時を確認できません";
  return new Intl.DateTimeFormat("ja-JP", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Tokyo",
  }).format(date);
}
