import {
  COST_LINE_MAX_JPY,
  JPY_MICROS_PER_YEN,
  decodeChangedCostLines,
  parseCostLines,
  type ChangedCostLines,
  type CostLinesChangeRequest,
  type CostLinesErrorCode,
  type ShownOrganizationUsage,
} from "@minori/contracts";

import { isConsentRequiredCode, readRejectionCode } from "../api-mutation.js";
import { readBoundedJson } from "../bounded-json.js";
import { COST_LINES_FAILURE_MESSAGES, type CostLinesFailure } from "./cost-lines-copy.js";
import { apiFetch } from "../platform/api-fetch.js";

export type CostLinesChangeResult =
  | Readonly<{ kind: "changed"; lines: ChangedCostLines }>
  | Readonly<{ kind: "session_changed" }>
  | Readonly<{ kind: "failed"; reason: CostLinesFailure }>;

const LIMITS = { maxBytes: 4_096, tooLargeError: "COST_LINES_RESPONSE_TOO_LARGE", missingBodyError: "COST_LINES_RESPONSE_MISSING" };
const SESSION_REQUIRED_CODE: CostLinesErrorCode = "VERIFIED_SESSION_REQUIRED";
const RELOADING_FAILURES: ReadonlySet<CostLinesFailure> = new Set([
  "COST_LINES_CHANGED", "COST_LINES_OWNER_REQUIRED", "ORGANIZATION_NOT_FOUND", "OUTCOME_UNKNOWN",
]);
const YEN_TEXT = /^[0-9]{1,6}$/u;

export function costLinesFailureNeedsReload(reason: CostLinesFailure): boolean {
  return RELOADING_FAILURES.has(reason);
}

function isCostLinesFailure(code: string): code is CostLinesFailure {
  return Object.hasOwn(COST_LINES_FAILURE_MESSAGES, code);
}

function enteredYen(text: string): number | null {
  const plain = text.normalize("NFKC").replaceAll(",", "").trim();
  return YEN_TEXT.test(plain) ? Number(plain) : null;
}

export function enteredCostLines(warning: string, stop: string) {
  return parseCostLines(enteredYen(warning), enteredYen(stop));
}

export type CostLinesField = "warning" | "stop";

export function faultyCostLinesField(warning: string): CostLinesField {
  return parseCostLines(enteredYen(warning), COST_LINE_MAX_JPY) === null ? "warning" : "stop";
}

export function monthlyCostJpyMicros({ estimated_cost_jpy_micros: settled, unsettled_reservation_jpy_micros: held }: ShownOrganizationUsage): number | null {
  return settled === null || held === null ? null : settled + held;
}

export function yenToMicros(yen: number): number {
  return yen * JPY_MICROS_PER_YEN;
}

export async function changeCostLines(
  organizationId: string,
  change: CostLinesChangeRequest,
  request: typeof fetch = apiFetch,
): Promise<CostLinesChangeResult> {
  const response = await request(`/api/v1/organizations/${encodeURIComponent(organizationId)}/cost-lines`, {
    method: "PUT", credentials: "same-origin", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(change),
  }).catch(() => null);
  if (response === null) return { kind: "failed", reason: "OUTCOME_UNKNOWN" };
  if (response.ok) {
    const lines = decodeChangedCostLines(await readBoundedJson(response, LIMITS).catch(() => null));
    return lines === null ? { kind: "failed", reason: "OUTCOME_UNKNOWN" } : { kind: "changed", lines };
  }
  const code = await readRejectionCode(response, LIMITS);
  if (code === SESSION_REQUIRED_CODE || isConsentRequiredCode(code)) return { kind: "session_changed" };
  return { kind: "failed", reason: code !== null && isCostLinesFailure(code) ? code : "OUTCOME_UNKNOWN" };
}
