import {
  type ConsentRecord,
  AI_RESULT_DISCLAIMER,
  CONSENT_DOCUMENTS,
  currentExternalAiConsent,
  EXTERNAL_AI_EXPLANATION,
} from "@minori/contracts";
import { useState, type ReactNode } from "react";

import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { fetchConsents, formatConsentDate, recordExternalAiConsent, withdrawConsentRecord } from "./model";
import "./styles.css";

type GateState =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "needed"; submitting: boolean; error: string | null }>
  | Readonly<{ kind: "granted" }>;

const RECORD_ERRORS = {
  stale: "説明が新しくなりました。画面を再読み込みしてから、もう一度許可してください。",
  terms_required: "利用規約とプライバシーポリシーへの同意が必要です。画面を再読み込みしてください。",
  failed: "許可を記録できませんでした。時間をおいて再度お試しください。",
} as const;

export function AiResultDisclaimer() {
  return <p className="ai-disclaimer">{AI_RESULT_DISCLAIMER}</p>;
}

export function ExternalAiConsentGate({
  userId,
  onUnauthorized,
  children,
}: {
  readonly userId: string;
  readonly onUnauthorized: () => void;
  readonly children: ReactNode;
}) {
  const [state, setState] = useState<GateState>({ kind: "loading" });

  useKeyedSubscription(`external-ai-consent:${userId}`, (signal) => {
    setState({ kind: "loading" });
    fetchConsents(signal)
      .then((result) => {
        if (signal.aborted) return;
        if (result.kind === "signed_out") {
          onUnauthorized();
          return;
        }
        if (result.kind === "unavailable") {
          setState({ kind: "unavailable" });
          return;
        }
        setState(currentExternalAiConsent(result.consents) === null
          ? { kind: "needed", submitting: false, error: null }
          : { kind: "granted" });
      })
      .catch(() => {
        if (!signal.aborted) setState({ kind: "unavailable" });
      });
  });

  async function allow() {
    if (state.kind !== "needed" || state.submitting) return;
    setState({ kind: "needed", submitting: true, error: null });
    try {
      const result = await recordExternalAiConsent();
      if (result.kind === "signed_out") {
        onUnauthorized();
        return;
      }
      setState(result.kind === "recorded"
        ? { kind: "granted" }
        : { kind: "needed", submitting: false, error: RECORD_ERRORS[result.kind] });
    } catch {
      setState({ kind: "needed", submitting: false, error: RECORD_ERRORS.failed });
    }
  }

  return (
    <>
      {state.kind === "granted" ? children : null}
      {state.kind === "loading" ? <p className="form-message" role="status">外部のAI事業者へ送る許可を確認しています…</p> : null}
      {state.kind === "unavailable" ? (
        <p className="form-message form-message--error" role="alert">許可の記録を確認できません。時間をおいて再度お試しください。</p>
      ) : null}
      {state.kind === "needed" ? (
        <section className="external-ai-consent" aria-labelledby="external-ai-consent-title">
          <h2 id="external-ai-consent-title">外部のAI事業者へ送る許可</h2>
          <p>{EXTERNAL_AI_EXPLANATION}</p>
          <p>送った内容は、この画面の結果をつくるためだけに使います。許可は設定画面からいつでも取り消せます。</p>
          <a className="touch-target" href={CONSENT_DOCUMENTS.privacy.path} target="_blank" rel="noreferrer">
            {CONSENT_DOCUMENTS.privacy.title}
          </a>
          {state.error === null ? null : <p className="form-message form-message--error" role="alert">{state.error}</p>}
          <button type="button" disabled={state.submitting} onClick={() => void allow()}>
            {state.submitting ? "記録しています…" : "許可してAIを使う"}
          </button>
        </section>
      ) : null}
      <AiResultDisclaimer />
    </>
  );
}

type SettingsState =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "ready"; record: ConsentRecord | null; confirming: boolean; withdrawing: boolean; failed: boolean }>;

export function ExternalAiConsentSettingsCard({
  userId,
  onUnauthorized,
}: {
  readonly userId: string;
  readonly onUnauthorized: () => void;
}) {
  const [state, setState] = useState<SettingsState>({ kind: "loading" });

  useKeyedSubscription(`external-ai-consent-settings:${userId}`, (signal) => {
    setState({ kind: "loading" });
    fetchConsents(signal)
      .then((result) => {
        if (signal.aborted) return;
        if (result.kind === "signed_out") {
          onUnauthorized();
          return;
        }
        setState(result.kind === "ready"
          ? { kind: "ready", record: currentExternalAiConsent(result.consents), confirming: false, withdrawing: false, failed: false }
          : { kind: "unavailable" });
      })
      .catch(() => {
        if (!signal.aborted) setState({ kind: "unavailable" });
      });
  });

  async function withdraw(record: ConsentRecord) {
    setState({ kind: "ready", record, confirming: false, withdrawing: true, failed: false });
    try {
      const result = await withdrawConsentRecord(record.id);
      if (result === "signed_out") {
        onUnauthorized();
        return;
      }
      setState(result === "withdrawn"
        ? { kind: "ready", record: null, confirming: false, withdrawing: false, failed: false }
        : { kind: "ready", record, confirming: false, withdrawing: false, failed: true });
    } catch {
      setState({ kind: "ready", record, confirming: false, withdrawing: false, failed: true });
    }
  }

  const record = state.kind === "ready" ? state.record : null;

  return (
    <section className="settings-card" aria-labelledby="external-ai-settings-title">
      <div>
        <h2 id="external-ai-settings-title">外部のAI事業者へ送る許可</h2>
        <p>{EXTERNAL_AI_EXPLANATION}許可を取り消すと、次にAIを使うときにもう一度確認します。</p>
        {state.kind === "loading" ? <p className="settings-note" role="status">許可の記録を確認しています…</p> : null}
        {state.kind === "unavailable" ? (
          <p className="form-message form-message--error" role="alert">許可の記録を表示できません。時間をおいて再度お試しください。</p>
        ) : null}
        {state.kind === "ready" ? (
          <div className="consent-records">
            <p className="settings-note">{record === null ? "許可していません" : `${formatConsentDate(record.recorded_at)} に許可`}</p>
            {record === null ? null : state.confirming ? (
              <div className="consent-records__confirm">
                <p>取り消すと、許可し直すまでAIを使えません。取り消しますか。</p>
                <button className="danger-button" type="button" onClick={() => void withdraw(record)}>許可を取り消す</button>
                <button className="secondary-button" type="button" onClick={() => setState({ ...state, confirming: false })}>やめる</button>
              </div>
            ) : (
              <button
                className="secondary-button"
                type="button"
                disabled={state.withdrawing}
                onClick={() => setState({ ...state, confirming: true, failed: false })}
              >
                {state.withdrawing ? "取り消しています…" : "許可を取り消す"}
              </button>
            )}
            {state.failed ? (
              <p className="form-message form-message--error" role="alert">許可を取り消せませんでした。時間をおいて再度お試しください。</p>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
