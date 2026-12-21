export type SessionCallbacks = Readonly<{ onUnauthorized?: (() => void) | undefined; onConsentRequired?: (() => void) | undefined }>;

export const SIGNED_OUT_OR_MISMATCHED: readonly string[] = ["unauthorized", "identity_mismatch"];
export const SIGNED_OUT: readonly string[] = ["unauthorized"];

export function notifySession(callbacks: SessionCallbacks, reason: string, signedOut: readonly string[]): void {
  if (reason === "consent_required") callbacks.onConsentRequired?.();
  else if (signedOut.includes(reason)) callbacks.onUnauthorized?.();
}
