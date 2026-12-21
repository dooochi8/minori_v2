import type { AiRunPageError } from "./hooks.js";

export type SessionCallbacks = Readonly<{ onUnauthorized?: (() => void) | undefined; onConsentRequired?: (() => void) | undefined }>;

export const SIGNED_OUT_OR_MISMATCHED: readonly AiRunPageError[] = ["unauthorized", "identity_mismatch"];
export const SIGNED_OUT: readonly AiRunPageError[] = ["unauthorized"];

export function notifySession(callbacks: SessionCallbacks, reason: AiRunPageError, signedOut: readonly AiRunPageError[]): void {
  if (reason === "consent_required") callbacks.onConsentRequired?.();
  else if (signedOut.includes(reason)) callbacks.onUnauthorized?.();
}
