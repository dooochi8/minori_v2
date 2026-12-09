import { decodeExportJob, type ExportFormat, type ExportScope } from "@minori/contracts";

import { readBoundedJson } from "../bounded-json.js";

export type ExportRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type ExportFailure = "signed_out" | "forbidden" | "too_large" | "authorization_changed" | "expired" | "unavailable";

export interface ExportedFile {
  readonly blob: Blob;
  readonly filename: string;
}

export type ExportResult = Readonly<{ kind: "ready"; file: ExportedFile }> | Readonly<{ kind: ExportFailure }>;

const JOB_LIMITS = { maxBytes: 4_096, tooLargeError: "EXPORT_RESPONSE_TOO_LARGE", missingBodyError: "EXPORT_RESPONSE_MISSING" };
const SAFE_FILENAME = /^minori-(?:history|organization)-\d{8}T\d{6}Z\.(?:json|md)$/u;

function failureFor(status: number, code: unknown): ExportFailure {
  if (status === 401) return "signed_out";
  if (status === 403) return "forbidden";
  if (status === 404) return "expired";
  if (status === 409 && code === "EXPORT_TOO_LARGE") return "too_large";
  if (status === 409 && code === "AUTHORIZATION_CHANGED") return "authorization_changed";
  return "unavailable";
}

async function errorCode(response: Response): Promise<unknown> {
  const body = await readBoundedJson(response, JOB_LIMITS).catch(() => null);
  return typeof body === "object" && body !== null && "code" in body ? body.code : null;
}

export function exportFilename(disposition: string | null, format: ExportFormat): string {
  const name = disposition?.match(/^attachment; filename="([^"]+)"$/u)?.[1];
  if (name !== undefined && SAFE_FILENAME.test(name)) return name;
  return format === "json" ? "minori-export.json" : "minori-export.md";
}

export async function requestExport(
  organizationId: string,
  scope: ExportScope,
  format: ExportFormat,
  idempotencyKey: string,
  request: ExportRequest = fetch,
): Promise<ExportResult> {
  const created = await request("/api/v1/exports", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
    body: JSON.stringify({ organization_id: organizationId, scope, format }),
  });
  if (created.status !== 202) return { kind: failureFor(created.status, await errorCode(created)) };
  const job = decodeExportJob(await readBoundedJson(created, JOB_LIMITS).catch(() => null));
  if (job === null) return { kind: "unavailable" };
  const delivered = await request(`/api/v1/exports/${encodeURIComponent(job.id)}`, { method: "GET", credentials: "same-origin", cache: "no-store" });
  if (delivered.status !== 200) return { kind: failureFor(delivered.status, await errorCode(delivered)) };
  const expectedType = format === "json" ? "application/json" : "text/markdown";
  if (!(delivered.headers.get("content-type") ?? "").startsWith(expectedType)) return { kind: "unavailable" };
  return { kind: "ready", file: { blob: await delivered.blob(), filename: exportFilename(delivered.headers.get("content-disposition"), format) } };
}
