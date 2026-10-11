import { useCallback, useLayoutEffect, useRef, useState } from "react";

import {
  acceptInvitation,
  createOperationId,
  type InvitationConflictState,
  type InvitationMutationResult,
  type InvitationRequest,
} from "./accept";

export type InvitationAcceptanceState =
  | Readonly<{ kind: "idle" }>
  | Readonly<{ kind: "submitting" }>
  | Readonly<{ kind: "accepted"; replayed: boolean }>
  | Readonly<{ kind: "unauthorized" }>
  | Readonly<{ kind: "forbidden" | "expired" | "wrong_email" | "invalid_or_wrong_account" | "already_member" | "revoked" | "failed"; message: string }>;

function acceptanceMessage(kind: Exclude<InvitationConflictState, "accepted" | "unknown"> | "failed"): string {
  if (kind === "expired") return "この招待の期限が切れています。";
  if (kind === "wrong_email" || kind === "invalid_or_wrong_account") {
    return "招待リンクが無効か、招待先と異なるアカウントです。最新の招待メールと宛先を確認してください。";
  }
  if (kind === "already_member") return "この園にはすでに参加しています。";
  if (kind === "revoked") return "この招待は取り消されています。";
  return "招待の状態を確認できませんでした。";
}

export function useInvitationAcceptance(
  invitationId: string,
  token: string,
  identityKey: string,
  onUnauthorized?: () => void,
  request: InvitationRequest = fetch,
) {
  const [state, setState] = useState<InvitationAcceptanceState>({ kind: "idle" });
  const operationIdRef = useRef(createOperationId());
  const inFlightRef = useRef<Promise<InvitationMutationResult> | null>(null);
  const attemptRef = useRef(0);

  useLayoutEffect(() => {
    attemptRef.current += 1;
    operationIdRef.current = createOperationId();
    inFlightRef.current = null;
    setState({ kind: "idle" });
    return () => {
      // A replaced link or unmounted card must not process an older response,
      // including a late 401 that would otherwise refresh the new session UI.
      attemptRef.current += 1;
      inFlightRef.current = null;
    };
  }, [identityKey, invitationId, token]);

  const accept = useCallback(() => {
    if (inFlightRef.current !== null) return inFlightRef.current;
    const attempt = attemptRef.current;
    setState({ kind: "submitting" });
    const promise = acceptInvitation(request, invitationId, token, operationIdRef.current);
    inFlightRef.current = promise;
    void promise.then((result) => {
      if (attemptRef.current !== attempt) return;
      if (result.kind === "ok") {
        setState({ kind: "accepted", replayed: result.replayed === true });
      } else if (result.kind === "unauthorized") {
        setState({ kind: "unauthorized" });
        onUnauthorized?.();
      } else if (result.kind === "conflict") {
        const kind = result.state === "expired" || result.state === "wrong_email" || result.state === "invalid_or_wrong_account" || result.state === "already_member" || result.state === "revoked"
          ? result.state
          : "failed";
        setState({ kind, message: acceptanceMessage(kind) });
      } else if (result.kind === "forbidden") {
        setState({ kind: "forbidden", message: "この招待を受け取る権限がありません。" });
      } else {
        setState({ kind: "failed", message: "招待を受け付けられませんでした。接続を確認して再度お試しください。" });
      }
    }).finally(() => {
      if (attemptRef.current === attempt) inFlightRef.current = null;
    });
    return promise;
  }, [invitationId, onUnauthorized, request, token]);

  return { state, accept };
}
