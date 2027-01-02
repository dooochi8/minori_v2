import { hasUnknownTextShareId, isActiveTextShare, isShareIdentifier, skipPageRowsWithUnknownIds, TEXT_HTTP_MAX_BYTES, textHandOverText, textResultView, textSectionsToHandOver, textSectionText, type ActiveTextShare, type TextResultSection, type TextResultView, type TextShare } from "@minori/contracts";

import {
  createOrganizationHttp,
  parseOrganizationShare,
  pathSegment,
  TextClientError,
  type OrganizationRequest,
  type OrganizationScope,
} from "../organization-http.js";
import { isAbortError } from "../platform/abort.js";
import { MANAGER_ROLES_LABEL } from "../role-labels.js";

export const SHARED_ARTIFACT_PAGE_SIZE = 20;
const SHARED_ARTIFACT_CURSOR = /^[A-Za-z0-9_-]{1,512}$/u;
const SHARED_ARTIFACT_TITLE_LENGTH = 40;

export type SharedArtifactError = "unauthorized" | "consent_required" | "forbidden" | "not_found" | "unavailable" | "invalid";
export type SharedArtifactRevokeError = SharedArtifactError | "conflict" | "unknown";

export type SharedArtifactResult<T> =
  | Readonly<{ kind: "ready"; value: T }>
  | Readonly<{ kind: "error"; reason: SharedArtifactError }>;

export interface SharedArtifactPage {
  readonly items: readonly ActiveTextShare[];
  readonly skippedIds: readonly string[];
  readonly nextCursor: string | null;
}

export type SharedArtifactRevokeResult =
  | Readonly<{ kind: "revoked" }>
  | Readonly<{ kind: "error"; reason: SharedArtifactRevokeError }>;

const RECHECKS_SESSION = {
  unauthorized: true,
  consent_required: true,
  forbidden: false,
  not_found: false,
  unavailable: false,
  invalid: false,
  conflict: false,
  unknown: false,
} as const satisfies Record<SharedArtifactRevokeError, boolean>;

export function rechecksSession(reason: SharedArtifactRevokeError): boolean {
  return RECHECKS_SESSION[reason];
}

function readError(reason: unknown): SharedArtifactError {
  if (!(reason instanceof TextClientError)) return "invalid";
  switch (reason.code) {
    case "unauthorized":
    case "consent_required":
    case "forbidden":
    case "not_found":
    case "unavailable":
      return reason.code;
    case "conflict":
    case "unknown":
    case "invalid":
      return "invalid";
  }
}

function revokeError(reason: unknown): SharedArtifactRevokeError {
  if (reason instanceof TextClientError) {
    if (reason.code === "conflict") return "conflict";
    if (reason.code === "unknown" || reason.mutationMayHaveCommitted) return "unknown";
  }
  return readError(reason);
}

function activeShare(value: unknown, organizationId: string): ActiveTextShare | null {
  const share = parseOrganizationShare(value, organizationId);
  return share !== null && isActiveTextShare(share) ? share : null;
}

function isCursor(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && SHARED_ARTIFACT_CURSOR.test(value));
}

export function parseSharedArtifactPage(value: unknown, organizationId: string): SharedArtifactPage | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  if (!("items" in value) || !Array.isArray(value.items) || value.items.length > SHARED_ARTIFACT_PAGE_SIZE) return null;
  if (!("next_cursor" in value) || !isCursor(value.next_cursor)) return null;
  const known = skipPageRowsWithUnknownIds(value.items, hasUnknownTextShareId, (row) => (row.organization_id === organizationId && isShareIdentifier(row.id) ? row.id : null));
  if (known === null) return null;
  const items: ActiveTextShare[] = [];
  for (const item of known.rows) {
    const share = activeShare(item, organizationId);
    if (share === null) return null;
    items.push(share);
  }
  return { items, skippedIds: known.skippedIds, nextCursor: value.next_cursor };
}

export async function fetchSharedArtifactPage(
  request: OrganizationRequest,
  scope: OrganizationScope,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<SharedArtifactResult<SharedArtifactPage>> {
  const { http } = createOrganizationHttp(scope, request);
  try {
    const query = cursor === null ? "" : `?cursor=${encodeURIComponent(cursor)}`;
    const body = await http(`/organizations/${pathSegment(scope.organizationId)}/shared-artifacts${query}`, {
      method: "GET",
      signal,
      maxBytes: TEXT_HTTP_MAX_BYTES * SHARED_ARTIFACT_PAGE_SIZE,
    });
    const page = parseSharedArtifactPage(body, scope.organizationId);
    return page === null ? { kind: "error", reason: "invalid" } : { kind: "ready", value: page };
  } catch (reason) {
    if (isAbortError(reason)) throw reason;
    return { kind: "error", reason: readError(reason) };
  }
}

export async function fetchSharedArtifact(
  request: OrganizationRequest,
  scope: OrganizationScope,
  shareId: string,
  signal?: AbortSignal,
): Promise<SharedArtifactResult<ActiveTextShare>> {
  const { http } = createOrganizationHttp(scope, request);
  try {
    const share = activeShare(await http(`/shared-artifacts/${pathSegment(shareId)}`, { method: "GET", signal }), scope.organizationId);
    return share === null || share.id !== shareId ? { kind: "error", reason: "invalid" } : { kind: "ready", value: share };
  } catch (reason) {
    if (isAbortError(reason)) throw reason;
    return { kind: "error", reason: readError(reason) };
  }
}

export async function revokeSharedArtifact(
  request: OrganizationRequest,
  scope: OrganizationScope,
  shareId: string,
  idempotencyKey: string,
  signal?: AbortSignal,
): Promise<SharedArtifactRevokeResult> {
  const { http } = createOrganizationHttp(scope, request);
  try {
    const body = await http(`/shared-artifacts/${pathSegment(shareId)}`, { method: "DELETE", body: {}, idempotencyKey, signal });
    const share = parseOrganizationShare(body, scope.organizationId);
    return share?.id === shareId && share.status === "revoked" ? { kind: "revoked" } : { kind: "error", reason: "unknown" };
  } catch (reason) {
    if (isAbortError(reason)) throw reason;
    return { kind: "error", reason: revokeError(reason) };
  }
}

export function sharedArtifactAuthorLabel(author: TextShare["author_display"]): string {
  switch (author.kind) {
    case "left": return "退園済み";
    case "deleted": return "退会済み";
    case "active": return author.name?.trim() || "名前未設定";
  }
}

export function sharedArtifactVisibilityLabel(visibility: TextShare["visibility"]): string {
  return visibility === "organization" ? "園全員" : `${MANAGER_ROLES_LABEL}のみ`;
}

export function sharedArtifactView(share: ActiveTextShare): TextResultView {
  return textResultView(share.feature_id, share.content);
}

export function sharedArtifactTitle(view: TextResultView): string | null {
  const section = view.kind === "sections" ? view.sections[0] : undefined;
  const first = (section?.title ?? section?.value)?.trim();
  if (!first) return null;
  const characters = [...(first.split("\n", 1)[0] ?? "")];
  return characters.length > SHARED_ARTIFACT_TITLE_LENGTH ? `${characters.slice(0, SHARED_ARTIFACT_TITLE_LENGTH).join("")}…` : characters.join("");
}

export interface SharedArtifactFieldCopy {
  readonly field: string;
  readonly label: string;
  readonly text: string;
}

export interface SharedArtifactCopies {
  readonly whole: { readonly text: string; readonly everyField: boolean };
  readonly fields: readonly SharedArtifactFieldCopy[];
}

export function sharedArtifactCopies(featureId: string, sections: readonly TextResultSection[]): SharedArtifactCopies {
  const handedOver = textSectionsToHandOver(featureId, sections);
  return {
    whole: { text: textHandOverText(featureId, sections), everyField: handedOver.length === sections.length },
    fields: sections.length > 1 ? sections.map((section) => ({ field: section.field, label: section.label, text: textSectionText(section) })) : [],
  };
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
