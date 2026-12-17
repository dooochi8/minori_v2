import {
  isOrganizationUsage,
  isUsageIdentifier,
  USAGE_RESPONSE_MAX_BYTES,
  type OrganizationUsage,
  type UsageBalance,
} from "@minori/contracts";

import { readBoundedJson } from "../bounded-json.js";
import { fetchManagementMembers } from "../invitations/model.js";

export type UsageFetchResult =
  | Readonly<{ kind: "ready"; usage: OrganizationUsage }>
  | Readonly<{ kind: "unauthorized" | "forbidden" | "unavailable" | "invalid" | "identity_mismatch" }>;

const USAGE_RESPONSE_LIMITS = {
  maxBytes: USAGE_RESPONSE_MAX_BYTES,
  tooLargeError: "USAGE_RESPONSE_TOO_LARGE",
  missingBodyError: "USAGE_RESPONSE_BODY_MISSING",
};

export async function fetchOrganizationUsage(
  organizationId: string,
  userId: string,
  signal: AbortSignal,
  request: typeof fetch = fetch,
): Promise<UsageFetchResult> {
  if (!isUsageIdentifier(organizationId) || !isUsageIdentifier(userId)) return { kind: "invalid" };
  const response = await request(`/api/v1/organizations/${encodeURIComponent(organizationId)}/usage`, {
    method: "GET", credentials: "same-origin", cache: "no-store", signal,
  });
  if (response.status === 401) return { kind: "unauthorized" };
  if (response.status === 403) return { kind: "forbidden" };
  if (!response.ok) return { kind: "unavailable" };
  const value = await readBoundedJson(response, USAGE_RESPONSE_LIMITS);
  if (!isOrganizationUsage(value)) return { kind: "invalid" };
  if (value.user_id !== userId || value.organization_id !== organizationId) return { kind: "identity_mismatch" };
  return { kind: "ready", usage: value };
}

export type UsageLoadResult =
  | Exclude<UsageFetchResult, { kind: "ready" }>
  | Readonly<{ kind: "ready"; usage: OrganizationUsage; memberNames: ReadonlyMap<string, string> | null }>;

export async function loadUsageWithMemberNames(
  organizationId: string,
  userId: string,
  signal: AbortSignal,
  request: typeof fetch = fetch,
): Promise<UsageLoadResult> {
  const [usage, members] = await Promise.all([
    fetchOrganizationUsage(organizationId, userId, signal, request),
    fetchManagementMembers(request, userId, organizationId, signal),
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

const OTHER_STAFF_LABEL = "ほかの職員";

export const hasOtherStaff = (balances: readonly UsageBalance[], viewerUserId: string) =>
  balances.some((balance) => balance.user_id !== null && balance.user_id !== viewerUserId);

export function usageScopeLabeler(
  balances: readonly UsageBalance[],
  viewerUserId: string,
  memberNames: ReadonlyMap<string, string>,
): (balanceUserId: string | null) => string {
  const others = [...new Set(balances.flatMap((balance) =>
    balance.user_id === null || balance.user_id === viewerUserId ? [] : [balance.user_id]))].sort();
  const nameCounts = new Map<string, number>();
  for (const id of others) {
    const name = memberNames.get(id);
    if (name !== undefined) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  }
  const labels = new Map<string, string>();
  const nameOrdinals = new Map<string, number>();
  let unnamed = 0;
  for (const id of others) {
    const name = memberNames.get(id);
    if (name === undefined) {
      unnamed += 1;
      labels.set(id, `${OTHER_STAFF_LABEL} ${unnamed}`);
    } else if (nameCounts.get(name) === 1) {
      labels.set(id, name);
    } else {
      const ordinal = (nameOrdinals.get(name) ?? 0) + 1;
      nameOrdinals.set(name, ordinal);
      labels.set(id, `${name}（${ordinal}）`);
    }
  }
  return (balanceUserId) => {
    if (balanceUserId === null) return "園共通";
    if (balanceUserId === viewerUserId) return "あなた";
    return labels.get(balanceUserId) ?? OTHER_STAFF_LABEL;
  };
}
