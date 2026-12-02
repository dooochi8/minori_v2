import { CONSENT_DOCUMENTS, type ConsentRecord } from "@minori/contracts";
import { useState, type FormEvent } from "react";

import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import {
  CONSENT_WITHDRAWN_MESSAGE,
  agreeToCurrentDocuments,
  currentConsentRows,
  fetchConsents,
  formatConsentDate,
  withdrawConsentRecord,
} from "./model";
import "./styles.css";

const SESSION_EXPIRED_MESSAGE = "Sessionの有効期限が切れました。ログインし直してください。";

export function ConsentDocumentLinks() {
  return (
    <ul className="consent-documents">
      {CONSENT_DOCUMENTS.map((document) => (
        <li key={document.kind}>
          <a href={document.path} target="_blank" rel="noreferrer">{document.title}</a>
          <span>{document.version} 版</span>
        </li>
      ))}
    </ul>
  );
}

type GateState = "idle" | "submitting" | "failed";

export function ConsentGate({ onSessionChanged }: { onSessionChanged: () => void }) {
  const [checked, setChecked] = useState(false);
  const [state, setState] = useState<GateState>("idle");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!checked || state === "submitting") return;
    setState("submitting");
    try {
      const result = await agreeToCurrentDocuments();
      if (result === "failed") {
        setState("failed");
        return;
      }
      onSessionChanged();
    } catch {
      setState("failed");
    }
  }

  async function signOut() {
    try {
      await fetch("/api/auth/sign-out", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
    } finally {
      onSessionChanged();
    }
  }

  return (
    <main className="session-entry" aria-labelledby="consent-title">
      <form className="session-entry__card consent-gate" onSubmit={submit} noValidate>
        <a className="brand brand--compact" href="/">minori</a>
        <p className="step-label">CONSENT</p>
        <h1 id="consent-title">利用規約とプライバシーポリシーへの同意</h1>
        <p>続けて使うには、次の文書の最新版に同意してください。同意するまで、AIの実行などの操作はできません。</p>
        <ConsentDocumentLinks />
        <label className="consent-check">
          <input
            type="checkbox"
            name="consent"
            checked={checked}
            onChange={(event) => setChecked(event.target.checked)}
            disabled={state === "submitting"}
          />
          <span>利用規約とプライバシーポリシーに同意します</span>
        </label>
        {state === "failed" ? (
          <p className="form-message form-message--error" role="alert">同意を記録できませんでした。時間をおいて再度お試しください。</p>
        ) : null}
        <button type="submit" disabled={!checked || state === "submitting"}>
          {state === "submitting" ? "記録しています…" : "同意して続ける"}
        </button>
        <button className="secondary-button consent-gate__sign-out" type="button" onClick={signOut} disabled={state === "submitting"}>
          同意せずにログアウト
        </button>
      </form>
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
  onSignedOut: (message: string) => unknown;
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
      const result = await withdrawConsentRecord(consentId);
      if (result === "failed") {
        setWithdraw({ kind: "failed" });
        return;
      }
      void onSignedOut(result === "withdrawn" ? CONSENT_WITHDRAWN_MESSAGE : SESSION_EXPIRED_MESSAGE);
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
