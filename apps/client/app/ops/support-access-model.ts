import {
  isOpsSupportGrantList,
  isOpsSupportResource,
  SUPPORT_GRANT_LIST_MAX_BYTES,
  SUPPORT_RESOURCE_MAX_BYTES,
  type OpsSupportGrant,
  type OpsSupportGrantList,
  type OpsSupportResource,
} from "@minori/contracts";

import { readBoundedJson } from "../bounded-json.js";
import { apiFetch } from "../platform/api-fetch.js";
import type { OpsRequest } from "./model.js";

export type OpsSupportResult<T> = Readonly<{ kind: "ready"; value: T }> | Readonly<{ kind: "not_found" | "unavailable" }>;

const GRANTS_PATH = "/api/v1/ops/support-access-grants";

async function read<T>(
  path: string,
  maxBytes: number,
  isExpected: (value: unknown) => value is T,
  request: OpsRequest,
  signal?: AbortSignal,
): Promise<OpsSupportResult<T>> {
  const response = await request(path, {
    method: "GET", credentials: "same-origin", cache: "no-store", ...(signal === undefined ? {} : { signal }),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return { kind: response.status === 404 ? "not_found" : "unavailable" };
  }
  const value = await readBoundedJson(response, {
    maxBytes, tooLargeError: "OPS_SUPPORT_RESPONSE_TOO_LARGE", missingBodyError: "OPS_SUPPORT_RESPONSE_MISSING",
  }).catch(() => null);
  return isExpected(value) ? { kind: "ready", value } : { kind: "unavailable" };
}

function resourcePath(grantId: string, resourceId: string): string {
  return `${GRANTS_PATH}/${encodeURIComponent(grantId)}/resources/${encodeURIComponent(resourceId)}`;
}

export function opsSupportImagePath(grantId: string, resourceId: string): string {
  return `${resourcePath(grantId, resourceId)}/image`;
}

export async function fetchOpsSupportGrants(
  operatorUserId: string,
  signal: AbortSignal,
  request: OpsRequest = apiFetch,
): Promise<OpsSupportResult<OpsSupportGrantList>> {
  const listed = await read(GRANTS_PATH, SUPPORT_GRANT_LIST_MAX_BYTES, isOpsSupportGrantList, request, signal);
  return listed.kind === "ready" && listed.value.operator_id !== operatorUserId ? { kind: "unavailable" } : listed;
}

export async function openOpsSupportResource(
  grant: OpsSupportGrant,
  resourceId: string,
  request: OpsRequest = apiFetch,
): Promise<OpsSupportResult<OpsSupportResource>> {
  const opened = await read(resourcePath(grant.id, resourceId), SUPPORT_RESOURCE_MAX_BYTES, isOpsSupportResource, request);
  if (opened.kind !== "ready") return opened;
  const { grant_id: grantId, resource_id: openedId, resource_type: resourceType } = opened.value;
  return grantId === grant.id && openedId === resourceId && resourceType === grant.resource_type ? opened : { kind: "unavailable" };
}
