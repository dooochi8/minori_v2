export const EXPORT_SCOPES = ["own_history", "organization_management"] as const;
export type ExportScope = (typeof EXPORT_SCOPES)[number];

export const EXPORT_FORMATS = ["json", "markdown"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export interface ExportJob {
  readonly id: string;
  readonly status: "completed";
  readonly expires_at: string;
}

const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

export function isExportScope(value: unknown): value is ExportScope {
  return EXPORT_SCOPES.some((scope) => scope === value);
}

export function isExportFormat(value: unknown): value is ExportFormat {
  return EXPORT_FORMATS.some((format) => format === value);
}

export function decodeExportJob(value: unknown): ExportJob | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  if (Object.keys(value).sort().join(",") !== "expires_at,id,status") return null;
  if (!("id" in value) || !("status" in value) || !("expires_at" in value)) return null;
  const { id, status, expires_at: expiresAt } = value;
  if (typeof id !== "string" || !IDENTIFIER.test(id) || status !== "completed") return null;
  if (typeof expiresAt !== "string" || !UTC_TIMESTAMP.test(expiresAt) || new Date(expiresAt).toISOString() !== expiresAt) return null;
  return { id, status, expires_at: expiresAt };
}
