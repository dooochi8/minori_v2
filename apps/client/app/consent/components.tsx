import { CONSENT_DOCUMENT_KINDS, CONSENT_DOCUMENTS, type ConsentRecord } from "@minori/contracts";
import { useState, type FormEvent, type ReactNode } from "react";

import {
  getSharedOfflineDraftLifecycle,
  type OfflineDraftLifecycleTicket,
} from "../offline-lifecycle";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import {
  CONSENT_LABEL,
  CONSENT_WITHDRAWN_MESSAGE,
  agreeToCurrentDocuments,
  currentConsentRows,
  fetchConsents,
  formatConsentDate,
  withdrawConsentRecord,
} from "./model";
import { PhraseText } from "../phrase-text";
import "./styles.css";

const SESSION_EXPIRED_MESSAGE = "Sessionの有効期限が切れました。ログインし直してください。";

type MarkSignedOut = (message: string, ticket?: OfflineDraftLifecycleTicket) => Promise<boolean>;

export function ConsentDocumentLinks() {
  return (
    <ul className="consent-documents">
      {CONSENT_DOCUMENT_KINDS.map((kind) => (
        <li key={kind}>
          <a href={CONSENT_DOCUMENTS[kind].path} target="_blank" rel="noreferrer">{CONSENT_DOCUMENTS[kind].title}</a>
          <span>{CONSENT_DOCUMENTS[kind].version} 版</span>
        </li>
      ))}
    </ul>
  );
}

export function ConsentCheckbox({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <>
      <ConsentDocumentLinks />
      <label className="consent-check">
        <input
          type="checkbox"
          name="consent"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          disabled={disabled}
          required
        />
        <span>{CONSENT_LABEL}</span>
      </label>
    </>
  );
}

type GateState = "idle" | "submitting" | "stale" | "failed";

const GATE_ERROR: Record<"stale" | "failed", string> = {
  stale: "文書の版が新しくなりました。画面を再読み込みしてから、もう一度同意してください。",
  failed: "同意を記録できませんでした。時間をおいて再度お試しください。",
};

export function ConsentGate({
  onRecorded,
  signOut,
}: {
  onRecorded: () => void;
  signOut: ReactNode;
}) {
  const [checked, setChecked] = useState(false);
  const [state, setState] = useState<GateState>("idle");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!checked || state === "submitting") return;
    setState("submitting");
    try {
      const result = await agreeToCurrentDocuments();
      if (result === "stale" || result === "failed") {
        setState(result);
        return;
      }
      onRecorded();
    } catch {
      setState("failed");
    }
  }

  return (
    <main className="session-entry" aria-labelledby="consent-title">
      <section className="session-entry__card consent-gate">
        <a className="brand brand--compact" href="/">minori</a>
        <p className="step-label">CONSENT</p>
        <h1 id="consent-title"><PhraseText phrases={["利用規約と", "プライバシー", "ポリシーへの", "同意"]} /></h1>
        <p>続けて使うには、次の文書の最新版に同意してください。同意するまで、AIの実行などの操作はできません。</p>
        <form onSubmit={submit} noValidate>
          <ConsentCheckbox checked={checked} disabled={state === "submitting"} onChange={setChecked} />
          {state === "stale" || state === "failed" ? (
            <p className="form-message form-message--error" role="alert">{GATE_ERROR[state]}</p>
          ) : null}
          <button type="submit" disabled={!checked || state === "submitting"}>
            {state === "submitting" ? "記録しています…" : "同意して続ける"}
          </button>
        </form>
        {signOut}
      </section>
    </main>
  );
}

type SettingsState =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "ready"; consents: readonly ConsentRecord[] }>;

type WithdrawState =
  | Readonly<{ kind: "idle" }>
  | Readonly<{ kind: "confirming"; consentId: string }>
  | Readonly<{ kind: "withdrawing"; consentId: string }>
  | Readonly<{ kind: "failed" }>;

export function ConsentSettingsCard({
  userId,
  onSignedOut,
}: {
  userId: string;
  onSignedOut: MarkSignedOut;
}) {
  const [state, setState] = useState<SettingsState>({ kind: "loading" });
  const [withdraw, setWithdraw] = useState<WithdrawState>({ kind: "idle" });

  useKeyedSubscription(`consents:${userId}`, (signal) => {
    setState({ kind: "loading" });
    fetchConsents(signal)
      .then((result) => {
        if (signal.aborted) return;
        if (result.kind === "signed_out") {
          void onSignedOut(SESSION_EXPIRED_MESSAGE);
          return;
        }
        setState(result.kind === "ready" ? result : { kind: "unavailable" });
      })
      .catch(() => {
        if (!signal.aborted) setState({ kind: "unavailable" });
      });
  });

  async function confirmWithdraw(consentId: string) {
    setWithdraw({ kind: "withdrawing", consentId });
    try {
      const captured = await getSharedOfflineDraftLifecycle().captureTicket();
      if (!captured.ok) {
        setWithdraw({ kind: "failed" });
        return;
      }
      const result = await withdrawConsentRecord(consentId);
      if (result === "failed") {
        setWithdraw({ kind: "failed" });
        return;
      }
      const cleared = await onSignedOut(
        result === "withdrawn" ? CONSENT_WITHDRAWN_MESSAGE : SESSION_EXPIRED_MESSAGE,
        captured.ticket,
      );
      if (!cleared) setWithdraw({ kind: "failed" });
    } catch {
      setWithdraw({ kind: "failed" });
    }
  }

  return (
    <section className="settings-card" aria-labelledby="consent-settings-title">
      <p className="settings-card__icon" aria-hidden="true">約</p>
      <div>
        <p className="step-label">CONSENT</p>
        <h2 id="consent-settings-title">利用規約とプライバシー</h2>
        <p>同意した文書の版と日時です。同意を撤回すると、すべての端末からログアウトし、再び同意するまで使えなくなります。アカウントとデータは残ります。</p>
        {state.kind === "loading" ? <p className="settings-note" role="status">同意の記録を確認しています…</p> : null}
        {state.kind === "unavailable" ? (
          <p className="form-message form-message--error" role="alert">同意の記録を表示できません。時間をおいて再度お試しください。</p>
        ) : null}
        {state.kind === "ready" ? (
          <ul className="consent-records">
            {currentConsentRows(state.consents).map(({ document, record }) => (
              <li key={document.kind}>
                <div>
                  <a href={document.path} target="_blank" rel="noreferrer">{document.title}</a>
                  <span>{document.version} 版</span>
                  <span>{record === null ? "未同意" : `${formatConsentDate(record.recorded_at)} に同意`}</span>
                </div>
                {record === null ? null : withdraw.kind === "confirming" && withdraw.consentId === record.id ? (
                  <div className="consent-records__confirm">
                    <p>撤回すると、すぐにログアウトします。撤回しますか。</p>
                    <button className="danger-button" type="button" onClick={() => void confirmWithdraw(record.id)}>撤回してログアウト</button>
                    <button className="secondary-button" type="button" onClick={() => setWithdraw({ kind: "idle" })}>やめる</button>
                  </div>
                ) : (
                  <button
                    className="secondary-button"
                    type="button"
                    disabled={withdraw.kind === "withdrawing"}
                    onClick={() => setWithdraw({ kind: "confirming", consentId: record.id })}
                  >
                    {withdraw.kind === "withdrawing" && withdraw.consentId === record.id ? "撤回しています…" : "同意を撤回"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : null}
        {withdraw.kind === "failed" ? (
          <p className="form-message form-message--error" role="alert">同意を撤回できませんでした。時間をおいて再度お試しください。</p>
        ) : null}
      </div>
    </section>
  );
}
