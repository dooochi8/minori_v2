import { CONSENT_REQUIRED_CODE, isPublicApiError } from "@minori/contracts";

import { readBoundedJson } from "./bounded-json.js";

export function jsonMutationInit(body: unknown, idempotencyKey: string = crypto.randomUUID()): RequestInit {
  return {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
    body: JSON.stringify(body),
  };
}

export async function readRejectionCode(
  response: Response,
  limits: Parameters<typeof readBoundedJson>[1],
): Promise<string | null> {
  const body: unknown = await readBoundedJson(response, limits).catch(() => null);
  return isPublicApiError(body) ? body.code : null;
}

export function isConsentRequiredCode(code: unknown): boolean {
  return code === CONSENT_REQUIRED_CODE;
}
