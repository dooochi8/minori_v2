import { ACCOUNT_DELETION_GRACE_DAYS, ROLE_LABELS, type DeletionRequest } from "@minori/contracts";
import { useState, type ReactNode } from "react";

import { getSharedOfflineDraftLifecycle, type OfflineDraftLifecycleTicket } from "../offline-lifecycle";
import { PhraseText } from "../phrase-text";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import {
  ACCOUNT_DELETION_SUMMARY,
  cancelAccountDeletion,
  deletionAcceptedMessage,
  fetchPendingDeletion,
  formatDeletionDeadline,
  requestAccountDeletion,
} from "./model";
import "./styles.css";

type MarkSignedOut = (message: string, ticket?: OfflineDraftLifecycleTicket) => Promise<boolean>;

const SESSION_EXPIRED_MESSAGE = "ログインの有効期限が切れました。ログインし直してください。";

type RequestState =
  | Readonly<{ kind: "idle" | "confirming" | "submitting" }>
  | Readonly<{ kind: "rejected"; message: string; reauthenticate: boolean }>;

const REJECTION_MESSAGE = {
  reauthentication_required: "安全のため、ログインしてから時間がたっていると削除できません。いったんログアウトし、ログインし直してから、もう一度削除してください。",
  last_owner: `ほかに${ROLE_LABELS.owner}がいない園があるため削除できません。先にほかの人を${ROLE_LABELS.owner}にしてください。`,
  failed: "削除を依頼できませんでした。時間をおいて再度お試しください。",
} as const;

export function AccountDeletionCard({
  userId,
  onSignedOut,
  signOut,
}: {
  userId: string;
  onSignedOut: MarkSignedOut;
  signOut: ReactNode;
}) {
  const [state, setState] = useState<RequestState>({ kind: "idle" });
  const [understood, setUnderstood] = useState(false);

  async function submit() {
    if (!understood || state.kind === "submitting") return;
    setState({ kind: "submitting" });
    try {
      const captured = await getSharedOfflineDraftLifecycle().captureTicket();
      if (!captured.ok) {
        setState({ kind: "rejected", message: REJECTION_MESSAGE.failed, reauthenticate: false });
        return;
      }
      const result = await requestAccountDeletion(userId);
      if (result.kind === "accepted" || result.kind === "signed_out") {
        const cleared = await onSignedOut(
          result.kind === "accepted" ? deletionAcceptedMessage(result.cancelDeadline) : SESSION_EXPIRED_MESSAGE,
          captured.ticket,
        );
        if (!cleared) setState({ kind: "rejected", message: REJECTION_MESSAGE.failed, reauthenticate: false });
        return;
      }
      setState({
        kind: "rejected",
        message: REJECTION_MESSAGE[result.kind],
        reauthenticate: result.kind === "reauthentication_required",
      });
    } catch {
      setState({ kind: "rejected", message: REJECTION_MESSAGE.failed, reauthenticate: false });
    }
  }

  return (
    <section className="settings-card settings-card--danger" aria-labelledby="account-deletion-title">
      <p className="settings-card__icon" aria-hidden="true">消</p>
      <div>
        <h2 id="account-deletion-title">アカウントの削除</h2>
        <p>{ACCOUNT_DELETION_SUMMARY}</p>
        {state.kind === "idle" ? (
          <button className="danger-button" type="button" onClick={() => setState({ kind: "confirming" })}>アカウントを削除する</button>
        ) : (
          <div className="account-deletion__confirm">
            <label className="consent-check">
              <input
                type="checkbox"
                checked={understood}
                onChange={(event) => setUnderstood(event.target.checked)}
                disabled={state.kind === "submitting"}
              />
              <span>{ACCOUNT_DELETION_GRACE_DAYS}日後に、園へ共有したものを含めて完全に消えることを理解しました</span>
            </label>
            {state.kind === "rejected" ? <p className="form-message form-message--error" role="alert">{state.message}</p> : null}
            {state.kind === "rejected" && state.reauthenticate ? signOut : null}
            <div className="account-deletion__actions">
              <button className="danger-button" type="button" onClick={() => void submit()} disabled={!understood || state.kind === "submitting"}>
                {state.kind === "submitting" ? "依頼しています…" : "削除を依頼してログアウト"}
              </button>
              <button
                className="secondary-button"
                type="button"
                onClick={() => {
                  setUnderstood(false);
                  setState({ kind: "idle" });
                }}
                disabled={state.kind === "submitting"}
              >
                やめる
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

type GateState =
  | Readonly<{ kind: "loading" | "unavailable" | "expired" | "cancelling" }>
  | Readonly<{ kind: "ready"; request: DeletionRequest | null; failed?: boolean }>;

export function DeletionPendingGate({
  onCancelled,
  onSignedOut,
  signOut,
}: {
  onCancelled: () => void;
  onSignedOut: () => void;
  signOut: ReactNode;
}) {
  const [state, setState] = useState<GateState>({ kind: "loading" });

  useKeyedSubscription("deletion-pending", (signal) => {
    fetchPendingDeletion(signal)
      .then((result) => {
        if (signal.aborted) return;
        if (result.kind === "signed_out") {
          onSignedOut();
          return;
        }
        setState(result.kind === "ready" ? { kind: "ready", request: result.request } : { kind: "unavailable" });
      })
      .catch(() => {
        if (!signal.aborted) setState({ kind: "unavailable" });
      });
  });

  async function cancel(request: DeletionRequest) {
    setState({ kind: "cancelling" });
    try {
      const result = await cancelAccountDeletion(request.id);
      if (result === "cancelled") {
        onCancelled();
        return;
      }
      if (result === "signed_out") {
        onSignedOut();
        return;
      }
      setState(result === "expired" ? { kind: "expired" } : { kind: "ready", request, failed: true });
    } catch {
      setState({ kind: "ready", request, failed: true });
    }
  }

  return (
    <main className="session-entry" aria-labelledby="deletion-pending-title">
      <section className="session-entry__card">
        <a className="brand brand--compact touch-target" href="/">minori</a>
        <h1 id="deletion-pending-title"><PhraseText phrases={["アカウントの", "削除の", "手続き中です"]} /></h1>
        {state.kind === "loading" ? <p role="status">削除の予定を確認しています…</p> : null}
        {state.kind === "unavailable" ? (
          <p className="form-message form-message--error" role="alert">削除の予定を確認できません。時間をおいて再度お試しください。</p>
        ) : null}
        {state.kind === "expired" ? (
          <p className="form-message form-message--error" role="alert">取り消せる期限を過ぎました。このアカウントは削除されます。</p>
        ) : null}
        {state.kind === "ready" && state.request === null ? (
          <p>取り消せる削除の依頼はありません。</p>
        ) : null}
        {(state.kind === "ready" && state.request !== null) || state.kind === "cancelling" ? (
          <>
            {state.kind === "ready" && state.request !== null ? (
              <p>
                <span className="account-deletion__deadline">{formatDeletionDeadline(state.request.cancel_deadline)}</span>
                に、このアカウントと、園へ共有したものを含むデータを完全に削除します。それまでは取り消して、これまでどおり使えます。
              </p>
            ) : null}
            {state.kind === "ready" && state.failed ? (
              <p className="form-message form-message--error" role="alert">取り消せませんでした。時間をおいて再度お試しください。</p>
            ) : null}
            <button
              type="button"
              disabled={state.kind === "cancelling"}
              onClick={() => {
                if (state.kind === "ready" && state.request !== null) void cancel(state.request);
              }}
            >
              {state.kind === "cancelling" ? "取り消しています…" : "削除を取り消す"}
            </button>
          </>
        ) : null}
        {signOut}
      </section>
    </main>
  );
}
