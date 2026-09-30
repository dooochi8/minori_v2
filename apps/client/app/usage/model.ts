import {
  isOrganizationUsage,
  isUsageIdentifier,
  USAGE_RESPONSE_MAX_BYTES,
  type OrganizationUsage,
} from "@minori/contracts";

export type UsageFetchResult =
  | Readonly<{ kind: "ready"; usage: OrganizationUsage }>
  | Readonly<{ kind: "unauthorized" | "forbidden" | "unavailable" | "invalid" | "identity_mismatch" }>;

async function readUsageJson(response: Response): Promise<unknown> {
  if (Number(response.headers.get("content-length")) > USAGE_RESPONSE_MAX_BYTES || !response.body) {
    throw new Error("USAGE_RESPONSE_INVALID");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > USAGE_RESPONSE_MAX_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error("USAGE_RESPONSE_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
}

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
  const value = await readUsageJson(response);
  if (!isOrganizationUsage(value)) return { kind: "invalid" };
  if (value.user_id !== userId || value.organization_id !== organizationId) return { kind: "identity_mismatch" };
  return { kind: "ready", usage: value };
}

/** Keep micro-yen precision, including nonzero amounts smaller than one yen. */
export function formatUsageYen(micros: number | null): string {
  if (micros === null) return "記録なし";
  const whole = Math.floor(micros / 1_000_000).toLocaleString("ja-JP");
  const fraction = String(micros % 1_000_000).padStart(6, "0").replace(/0+$/u, "");
  return `${whole}${fraction ? `.${fraction}` : ""} 円`;
}
