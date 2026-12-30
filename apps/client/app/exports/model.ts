import { decodeExportJob, isExportErrorCode, isPublicApiError, type ExportErrorCode, type ExportFormat, type ExportScope } from "@minori/contracts";

import { isConsentRequiredCode } from "../api-mutation.js";
import { readBoundedJson } from "../bounded-json.js";
import { apiFetch } from "../platform/api-fetch.js";

export type ExportRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type ExportFailure = "signed_out" | "consent_required" | "forbidden" | "too_large" | "quota_exceeded" | "authorization_changed" | "expired" | "unavailable";

const EXPORT_SESSION_RECHECKS = ["signed_out", "consent_required"] as const satisfies readonly ExportFailure[];

export type ExportSessionRecheck = typeof EXPORT_SESSION_RECHECKS[number];

export function exportRechecksSession(kind: ExportFailure): kind is ExportSessionRecheck {
  return EXPORT_SESSION_RECHECKS.some((candidate) => candidate === kind);
}

export interface ExportedFile {
  readonly blob: Blob;
  readonly filename: string;
}

export type ExportResult = Readonly<{ kind: "ready"; file: ExportedFile }> | Readonly<{ kind: ExportFailure }>;

const JOB_LIMITS = { maxBytes: 4_096, tooLargeError: "EXPORT_RESPONSE_TOO_LARGE", missingBodyError: "EXPORT_RESPONSE_MISSING" };
const SAFE_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.(?:json|md)$/u;

function failureFor(code: ExportErrorCode | null): ExportFailure {
  switch (code) {
    case "VERIFIED_SESSION_REQUIRED": return "signed_out";
    case "EXPORT_FORBIDDEN": return "forbidden";
    case "EXPORT_NOT_FOUND": return "expired";
    case "EXPORT_TOO_LARGE": return "too_large";
    case "EXPORT_QUOTA_EXCEEDED": return "quota_exceeded";
    case "AUTHORIZATION_CHANGED":
    case "EXPORT_MEMBERSHIP_CHANGED": return "authorization_changed";
    default: return "unavailable";
  }
}

async function failure(response: Response): Promise<ExportFailure> {
  const body = await readBoundedJson(response, JOB_LIMITS).catch(() => null);
  if (response.status === 403 && isPublicApiError(body) && isConsentRequiredCode(body.code)) return "consent_required";
  const code = isPublicApiError(body) && isExportErrorCode(body.code) ? body.code : null;
  return code === null && response.status === 401 ? "signed_out" : failureFor(code);
}

export function exportFilename(disposition: string | null, format: ExportFormat): string {
  const name = disposition?.match(/^attachment; filename="([^"]+)"$/u)?.[1];
  if (name !== undefined && SAFE_FILENAME.test(name) && name.endsWith(format === "json" ? ".json" : ".md")) return name;
  return format === "json" ? "minori-export.json" : "minori-export.md";
}

export async function requestExport(
  organizationId: string,
  scope: ExportScope,
  format: ExportFormat,
  idempotencyKey: string,
  request: ExportRequest = apiFetch,
): Promise<ExportResult> {
  const created = await request("/api/v1/exports", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
    body: JSON.stringify({ organization_id: organizationId, scope, format }),
  });
  if (created.status !== 202) return { kind: await failure(created) };
  const job = decodeExportJob(await readBoundedJson(created, JOB_LIMITS).catch(() => null));
  if (job === null) return { kind: "unavailable" };
  const delivered = await request(`/api/v1/exports/${encodeURIComponent(job.id)}`, { method: "GET", credentials: "same-origin", cache: "no-store" });
  if (delivered.status !== 200) return { kind: await failure(delivered) };
  const expectedType = format === "json" ? "application/json" : "text/markdown";
  if (!(delivered.headers.get("content-type") ?? "").startsWith(expectedType)) return { kind: "unavailable" };
  return { kind: "ready", file: { blob: await delivered.blob(), filename: exportFilename(delivered.headers.get("content-disposition"), format) } };
}
