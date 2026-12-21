import type { AiRunPageError } from "./hooks.js";

export type SessionCallbacks = Readonly<{ onUnauthorized?: (() => void) | undefined; onConsentRequired?: (() => void) | undefined }>;

export type SessionNoticeScope = "history" | "detail";

type SessionNotice = "sign_in" | "consent" | "none";

const DETAIL_NOTICE = {
  identity_unavailable: "none",
  unauthorized: "sign_in",
  consent_required: "consent",
  forbidden: "none",
  not_found: "none",
  unavailable: "none",
  identity_mismatch: "none",
  invalid: "none",
} as const satisfies Record<AiRunPageError, SessionNotice>;

const HISTORY_NOTICE = { ...DETAIL_NOTICE, identity_mismatch: "sign_in" } as const satisfies Record<AiRunPageError, SessionNotice>;

export function notifySession(callbacks: SessionCallbacks, reason: AiRunPageError, scope: SessionNoticeScope): void {
  const notice: SessionNotice = (scope === "history" ? HISTORY_NOTICE : DETAIL_NOTICE)[reason];
  if (notice === "consent") callbacks.onConsentRequired?.();
  else if (notice === "sign_in") callbacks.onUnauthorized?.();
}
