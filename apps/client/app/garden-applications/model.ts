import {
  isMyOrganizationApplications,
  isOpsOrganizationApplication,
  isOpsOrganizationApplications,
  isOrganizationApplication,
  isPublicApiError,
  OPS_ORGANIZATION_APPLICATIONS_PATH,
  ORGANIZATION_APPLICATIONS_PATH,
  ORGANIZATION_APPLICATIONS_RESPONSE_MAX_BYTES,
  type MyOrganizationApplications,
  type OpsOrganizationApplication,
  type OpsOrganizationApplications,
  type OrganizationApplication,
  type OrganizationApplicationInput,
} from "@minori/contracts";

import { readBoundedJson } from "../bounded-json.js";
import { apiFetch } from "../platform/api-fetch.js";

export type GardenApplicationRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const LIMITS = {
  maxBytes: ORGANIZATION_APPLICATIONS_RESPONSE_MAX_BYTES,
  tooLargeError: "ORGANIZATION_APPLICATION_RESPONSE_TOO_LARGE",
  missingBodyError: "ORGANIZATION_APPLICATION_RESPONSE_MISSING",
};

export type MyApplicationsResult =
  | Readonly<{ kind: "ready"; value: MyOrganizationApplications }>
  | Readonly<{ kind: "unauthorized" }>
  | Readonly<{ kind: "unavailable" }>;

export type SubmitApplicationResult =
  | Readonly<{ kind: "submitted"; application: OrganizationApplication }>
  | Readonly<{ kind: "refused"; code: string; message: string }>
  | Readonly<{ kind: "unauthorized" }>
  | Readonly<{ kind: "unavailable" }>;

export type OpsApplicationsResult =
  | Readonly<{ kind: "ready"; value: OpsOrganizationApplications }>
  | Readonly<{ kind: "not_found" }>
  | Readonly<{ kind: "unavailable" }>;

export type DecideApplicationResult =
  | Readonly<{ kind: "decided"; application: OpsOrganizationApplication }>
  | Readonly<{ kind: "refused"; code: string; message: string }>
  | Readonly<{ kind: "not_found" }>
  | Readonly<{ kind: "unavailable" }>;

const SUBMIT_REJECTION_CODES: ReadonlySet<string> = new Set([
  "INVALID_ORGANIZATION_APPLICATION",
  "ORGANIZATION_APPLICATION_PENDING",
  "ORGANIZATION_APPLICATIONS_CLOSED",
  "IDEMPOTENCY_CONFLICT",
]);

const DECISION_REJECTION_CODES: ReadonlySet<string> = new Set([
  "INVALID_REJECTION_REASON",
  "ORGANIZATION_APPLICATION_DECIDED",
  "ORGANIZATION_APPLICATION_APPLICANT_UNAVAILABLE",
  "ORGANIZATION_APPLICATION_OWN",
]);

async function readBody(response: Response): Promise<unknown> {
  return readBoundedJson(response, LIMITS).catch(() => null);
}

type Refusal = Readonly<{ kind: "refused"; code: string; message: string }>;

function refusal(body: unknown, codes: ReadonlySet<string>): Refusal | null {
  return isPublicApiError(body) && codes.has(body.code) ? { kind: "refused", code: body.code, message: body.message } : null;
}

const GET_INIT: RequestInit = { method: "GET", credentials: "same-origin", cache: "no-store" };

export async function fetchMyApplications(
  signal: AbortSignal,
  request: GardenApplicationRequest = apiFetch,
): Promise<MyApplicationsResult> {
  const response = await request(ORGANIZATION_APPLICATIONS_PATH, { ...GET_INIT, signal });
  const body = await readBody(response);
  if (response.status === 401) return { kind: "unauthorized" };
  if (!response.ok || !isMyOrganizationApplications(body)) return { kind: "unavailable" };
  return { kind: "ready", value: body };
}

export async function submitApplication(
  input: OrganizationApplicationInput,
  idempotencyKey: string,
  request: GardenApplicationRequest = apiFetch,
): Promise<SubmitApplicationResult> {
  const response = await request(ORGANIZATION_APPLICATIONS_PATH, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
    body: JSON.stringify(input),
  });
  const body = await readBody(response);
  if (response.status === 201 && isOrganizationApplication(body)) return { kind: "submitted", application: body };
  if (response.status === 401) return { kind: "unauthorized" };
  return refusal(body, SUBMIT_REJECTION_CODES) ?? { kind: "unavailable" };
}

export async function fetchOpsApplications(
  signal: AbortSignal,
  request: GardenApplicationRequest = apiFetch,
): Promise<OpsApplicationsResult> {
  const response = await request(OPS_ORGANIZATION_APPLICATIONS_PATH, { ...GET_INIT, signal });
  const body = await readBody(response);
  if (response.status === 404) return { kind: "not_found" };
  if (!response.ok || !isOpsOrganizationApplications(body)) return { kind: "unavailable" };
  return { kind: "ready", value: body };
}

export type ApplicationDecision =
  | Readonly<{ action: "approve" }>
  | Readonly<{ action: "reject"; reason: string }>;

export async function decideApplication(
  applicationId: string,
  decision: ApplicationDecision,
  request: GardenApplicationRequest = apiFetch,
): Promise<DecideApplicationResult> {
  const response = await request(
    `${OPS_ORGANIZATION_APPLICATIONS_PATH}/${encodeURIComponent(applicationId)}/${decision.action}`,
    {
      method: "POST",
      credentials: "same-origin",
      ...(decision.action === "reject"
        ? { headers: { "content-type": "application/json" }, body: JSON.stringify({ reason: decision.reason }) }
        : {}),
    },
  );
  const body = await readBody(response);
  if (response.ok && isOpsOrganizationApplication(body) && body.id === applicationId) {
    return { kind: "decided", application: body };
  }
  const refused = refusal(body, DECISION_REJECTION_CODES);
  if (refused !== null) return refused;
  return response.status === 404 ? { kind: "not_found" } : { kind: "unavailable" };
}

export function hasPendingApplication(value: MyOrganizationApplications): boolean {
  return value.applications.some((application) => application.status === "pending");
}

export const APPLICATION_STATUS_LABELS: Readonly<Record<OrganizationApplication["status"], string>> = {
  pending: "審査中",
  approved: "承認済み",
  rejected: "却下",
};
