import {
  decodeOpsSupportGrantList,
  isOpsSupportResource,
  SUPPORT_GRANT_LIST_MAX_BYTES,
  SUPPORT_RESOURCE_MAX_BYTES,
  type OpsSupportGrant,
  type ShownOpsSupportGrantList,
  type OpsSupportResource,
} from "@minori/contracts";

import { apiFetch } from "../platform/api-fetch.js";
import { readOps, type OpsReadResult, type OpsRequest } from "./model.js";

const GRANTS_PATH = "/api/v1/ops/support-access-grants";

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
): Promise<OpsReadResult<ShownOpsSupportGrantList>> {
  const listed = await readOps(GRANTS_PATH, SUPPORT_GRANT_LIST_MAX_BYTES, decodeOpsSupportGrantList, request, signal);
  return listed.kind === "ready" && listed.value.operator_id !== operatorUserId ? { kind: "unavailable" } : listed;
}

export async function openOpsSupportResource(
  grant: OpsSupportGrant,
  resourceId: string,
  request: OpsRequest = apiFetch,
): Promise<OpsReadResult<OpsSupportResource>> {
  const opened = await readOps(resourcePath(grant.id, resourceId), SUPPORT_RESOURCE_MAX_BYTES, (value) => (isOpsSupportResource(value) ? value : null), request);
  if (opened.kind !== "ready") return opened;
  const { grant_id: grantId, resource_id: openedId, resource_type: resourceType } = opened.value;
  return grantId === grant.id && openedId === resourceId && resourceType === grant.resource_type ? opened : { kind: "unavailable" };
}
