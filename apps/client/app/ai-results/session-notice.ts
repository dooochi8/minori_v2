import type { AiRunHistoryEntryUpdateResult } from "./history-entry.js";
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

const ENTRY_UPDATE_NOTICE = {
  ready: "none",
  invalid_title: "none",
  title_unavailable: "none",
  unauthorized: "sign_in",
  consent_required: "consent",
  not_found: "none",
  unavailable: "none",
  invalid: "none",
} as const satisfies Record<AiRunHistoryEntryUpdateResult["kind"], SessionNotice>;

export function notifyEntryUpdateSession(callbacks: SessionCallbacks, kind: AiRunHistoryEntryUpdateResult["kind"]): void {
  callSession(callbacks, ENTRY_UPDATE_NOTICE[kind]);
}

function callSession(callbacks: SessionCallbacks, notice: SessionNotice): void {
  if (notice === "consent") callbacks.onConsentRequired?.();
  else if (notice === "sign_in") callbacks.onUnauthorized?.();
}

export function notifySession(callbacks: SessionCallbacks, reason: AiRunPageError, scope: SessionNoticeScope): void {
  callSession(callbacks, (scope === "history" ? HISTORY_NOTICE : DETAIL_NOTICE)[reason]);
}
