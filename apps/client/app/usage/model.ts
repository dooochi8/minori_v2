import {
  decodeOrganizationUsage,
  isUsageIdentifier,
  USAGE_RESPONSE_MAX_BYTES,
  type ShownOrganizationUsage,
  type UsageBalance,
} from "@minori/contracts";

import { isConsentRequiredCode, readRejectionCode } from "../api-mutation.js";
import { readBoundedJson } from "../bounded-json.js";
import { fetchManagementMembers } from "../invitations/model.js";
import { apiFetch } from "../platform/api-fetch.js";

export type UsageFetchResult =
  | Readonly<{ kind: "ready"; usage: ShownOrganizationUsage }>
  | Readonly<{ kind: "unauthorized" | "consent_required" | "forbidden" | "unavailable" | "invalid" | "identity_mismatch" }>;

const USAGE_RESPONSE_LIMITS = {
  maxBytes: USAGE_RESPONSE_MAX_BYTES,
  tooLargeError: "USAGE_RESPONSE_TOO_LARGE",
  missingBodyError: "USAGE_RESPONSE_BODY_MISSING",
};

export async function fetchOrganizationUsage(
  organizationId: string,
  userId: string,
  signal: AbortSignal,
  request: typeof fetch = apiFetch,
): Promise<UsageFetchResult> {
  if (!isUsageIdentifier(organizationId) || !isUsageIdentifier(userId)) return { kind: "invalid" };
  const response = await request(`/api/v1/organizations/${encodeURIComponent(organizationId)}/usage`, {
    method: "GET", credentials: "same-origin", cache: "no-store", signal,
  });
  if (response.status === 401) return { kind: "unauthorized" };
  if (response.status === 403) {
    return isConsentRequiredCode(await readRejectionCode(response, USAGE_RESPONSE_LIMITS)) ? { kind: "consent_required" } : { kind: "forbidden" };
  }
  if (!response.ok) return { kind: "unavailable" };
  const usage = decodeOrganizationUsage(await readBoundedJson(response, USAGE_RESPONSE_LIMITS));
  if (usage === null) return { kind: "invalid" };
  if (usage.user_id !== userId || usage.organization_id !== organizationId) return { kind: "identity_mismatch" };
  return { kind: "ready", usage };
}

export type UsageLoadResult =
  | Exclude<UsageFetchResult, { kind: "ready" }>
  | Readonly<{ kind: "ready"; usage: ShownOrganizationUsage; memberNames: ReadonlyMap<string, string> | null }>;

export async function loadUsageWithMemberNames(
  organizationId: string,
  userId: string,
  signal: AbortSignal,
  request: typeof fetch = apiFetch,
): Promise<UsageLoadResult> {
  const [usage, members] = await Promise.all([
    fetchOrganizationUsage(organizationId, userId, signal, request),
    fetchManagementMembers({ request, userId, organizationId, signal }),
  ]);
  if (usage.kind !== "ready") return usage;
  return {
    kind: "ready",
    usage: usage.usage,
    memberNames: members.kind === "ready" ? new Map(members.members.map((member) => [member.userId, member.name])) : null,
  };
}

const MICROS_PER_YEN = 1_000_000;

export function formatUsageYen(micros: number | null): string {
  if (micros === null) return "記録なし";
  if (micros > 0 && micros < MICROS_PER_YEN) return "1 円未満";
  const yen = Math.round(micros / MICROS_PER_YEN).toLocaleString("ja-JP");
  return micros % MICROS_PER_YEN === 0 ? `${yen} 円` : `約 ${yen} 円`;
}

export function formatMonthlyYen({ data_state: state }: ShownOrganizationUsage, micros: number | null): string {
  return micros === null && state === "unknown" ? "表示できません" : formatUsageYen(micros);
}

const SHARED_SCOPE_LABEL = "園共通";
const OWN_SCOPE_LABEL = "あなた";
const OTHER_STAFF_LABEL = "ほかの職員";

const looksLikeFixedLabel = (name: string) =>
  name === SHARED_SCOPE_LABEL || name === OWN_SCOPE_LABEL || name.startsWith(OTHER_STAFF_LABEL);

export type ScopedUsageBalance = Readonly<{ balance: UsageBalance; scope: string }>;

export function labelUsageScopes(
  balances: readonly UsageBalance[],
  viewerUserId: string,
  memberNames: ReadonlyMap<string, string> | null,
): Readonly<{ rows: readonly ScopedUsageBalance[]; namesMissing: boolean }> {
  const others = [...new Set(balances.flatMap((balance) =>
    balance.user_id === null || balance.user_id === viewerUserId ? [] : [balance.user_id]))].sort();
  const nameOf = (userId: string) => memberNames?.get(userId);
  const unnamed = others.filter((userId) => nameOf(userId) === undefined);
  const staffLabel = (userId: string) => {
    const name = nameOf(userId);
    if (name === undefined) return `${OTHER_STAFF_LABEL} ${unnamed.indexOf(userId) + 1}`;
    const sameName = others.filter((other) => nameOf(other) === name);
    return sameName.length === 1 && !looksLikeFixedLabel(name) ? name : `${name}（${sameName.indexOf(userId) + 1}）`;
  };
  return {
    rows: balances.map((balance) => ({
      balance,
      scope: balance.user_id === null ? SHARED_SCOPE_LABEL
        : balance.user_id === viewerUserId ? OWN_SCOPE_LABEL
        : staffLabel(balance.user_id),
    })),
    namesMissing: memberNames === null && others.length > 0,
  };
}

const LOW_REMAINING_PERCENT = 20;

export type RemainingGauge = Readonly<{ share: number; caption: string; percentLabel: string; tone: "warn" | undefined }>;

export function remainingGauge(remaining: number, limit: number): RemainingGauge {
  const kept = limit > 0 ? Math.min(limit, Math.max(0, remaining)) : 0;
  const percent = limit > 0 ? Math.floor((kept * 100) / limit) : 0;
  const low = percent <= LOW_REMAINING_PERCENT;
  return {
    share: limit > 0 ? kept / limit : 0,
    caption: low && kept > 0 ? "残りわずか" : "残り",
    percentLabel: kept > 0 && percent === 0 ? "1%未満" : `${percent}%`,
    tone: low ? "warn" : undefined,
  };
}
