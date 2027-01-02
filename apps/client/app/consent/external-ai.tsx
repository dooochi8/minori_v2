import {
  type ConsentRecord,
  CONSENT_DOCUMENTS,
  currentExternalAiConsent,
  EXTERNAL_AI_EXPLANATION,
} from "@minori/contracts";
import { useRef, useState, type ReactNode } from "react";

import { focusIsOutside, useFocusOnChange } from "../platform/use-focus-on-change.js";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { ExternalAiConsentStandingContext, type ExternalAiConsentStanding } from "./external-ai-standing.js";
import {
  fetchConsents,
  formatConsentDate,
  recordExternalAiConsent,
  withdrawConsentRecord,
  type ConsentListResult,
} from "./model";
import "./styles.css";

const RECORD_ERRORS = {
  stale: "説明が新しくなりました。画面を再読み込みしてから、もう一度許可してください。",
  terms_required: "利用規約とプライバシーポリシーへの同意が必要です。画面を再読み込みしてください。",
  failed: "許可を記録できませんでした。時間をおいて再度お試しください。",
} as const;

type RecordFailure = keyof typeof RECORD_ERRORS;

type GateState =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "needed"; submitting: boolean; failure: RecordFailure | null }>
  | Readonly<{ kind: "granted"; justRecorded: boolean }>;

type ReadableConsentList = Exclude<ConsentListResult, Readonly<{ kind: "signed_out" }>>;

const STANDING_AFTER_FAILURE = {
  stale: "reload_needed",
  terms_required: "reload_needed",
  failed: "needed",
} as const satisfies Record<RecordFailure, ExternalAiConsentStanding>;

function gateStanding(state: GateState): ExternalAiConsentStanding {
  return state.kind === "needed" && state.failure !== null ? STANDING_AFTER_FAILURE[state.failure] : state.kind;
}

function useConsentList(
  key: string,
  onUnauthorized: () => void,
  onResult: (result: ReadableConsentList) => void,
): () => void {
  const [attempt, setAttempt] = useState(0);
  useKeyedSubscription(`${key}:${attempt}`, (signal) => {
    fetchConsents(signal)
      .then((result) => {
        if (signal.aborted) return;
        if (result.kind === "signed_out") {
          onResult({ kind: "unavailable" });
          onUnauthorized();
          return;
        }
        onResult(result);
      })
      .catch(() => {
        if (!signal.aborted) onResult({ kind: "unavailable" });
      });
  });
  return () => setAttempt((value) => value + 1);
}

export function ExternalAiConsentGate({
  userId,
  onUnauthorized,
  savedResultOpen,
  children,
}: {
  readonly userId: string;
  readonly onUnauthorized: () => void;
  readonly savedResultOpen: boolean;
  readonly children: ReactNode;
}) {
  const [state, setState] = useState<GateState>({ kind: "loading" });
  const retry = useConsentList(`external-ai-consent:${userId}`, onUnauthorized, (result) => {
    if (result.kind === "unavailable") {
      setState({ kind: "unavailable" });
      return;
    }
    setState(currentExternalAiConsent(result.consents) === null
      ? { kind: "needed", submitting: false, failure: null }
      : { kind: "granted", justRecorded: false });
  });

  function reload() {
    setState({ kind: "loading" });
    retry();
  }

  async function allow() {
    if (state.kind !== "needed" || state.submitting) return;
    setState({ ...state, submitting: true });
    try {
      const result = await recordExternalAiConsent();
      if (result === "signed_out") {
        setState({ kind: "unavailable" });
        onUnauthorized();
        return;
      }
      setState(result === "recorded"
        ? { kind: "granted", justRecorded: true }
        : { kind: "needed", submitting: false, failure: result });
    } catch {
      setState({ kind: "needed", submitting: false, failure: "failed" });
    }
  }

  const justRecorded = state.kind === "granted" && state.justRecorded;
  const showsForm = state.kind === "granted" || savedResultOpen;
  const recordedRef = useRef<HTMLParagraphElement>(null);
  useFocusOnChange(justRecorded, () => focusIsOutside(recordedRef.current) ? null : recordedRef.current, { preventScroll: true });

  return (
    <ExternalAiConsentStandingContext value={gateStanding(state)}>
      {justRecorded ? <p ref={recordedRef} className="sr-only" role="status" tabIndex={-1}>外部のAI事業者へ送る許可を記録しました。</p> : null}
      {state.kind === "loading" ? <p className="form-message" role="status">外部のAI事業者へ送る許可を確認しています…</p> : null}
      {state.kind === "unavailable" ? (
        <div className="external-ai-consent" role="alert">
          <p>許可の記録を確認できません。時間をおいて再度お試しください。</p>
          <button className="secondary-button" type="button" onClick={reload}>もう一度確認する</button>
        </div>
      ) : null}
      {state.kind === "needed" ? (
        <section className="external-ai-consent" aria-labelledby="external-ai-consent-title">
          <h2 id="external-ai-consent-title">外部のAI事業者へ送る許可</h2>
          <p>{EXTERNAL_AI_EXPLANATION}</p>
          <p>許可は作成画面すべてに共通です。設定画面からいつでも取り消せます。</p>
          <a className="touch-target" href={CONSENT_DOCUMENTS.privacy.path} target="_blank" rel="noreferrer">
            {CONSENT_DOCUMENTS.privacy.title}（新しいタブで開きます）
          </a>
          {state.submitting || state.failure === null ? null : <p className="form-message form-message--error" role="alert">{RECORD_ERRORS[state.failure]}</p>}
          <button type="button" aria-disabled={state.submitting} onClick={() => void allow()}>
            {state.submitting ? "記録しています…" : "許可してAIを使う"}
          </button>
        </section>
      ) : null}
      {showsForm ? children : null}
    </ExternalAiConsentStandingContext>
  );
}

type SettingsState =
  | Readonly<{ kind: "loading" }>
  | ReadableConsentList;

type WithdrawState =
  | Readonly<{ kind: "idle" }>
  | Readonly<{ kind: "confirming"; consentId: string }>
  | Readonly<{ kind: "withdrawing"; consentId: string }>
  | Readonly<{ kind: "withdrawn" }>
  | Readonly<{ kind: "failed" }>;

function activeExternalAiConsent(consents: readonly ConsentRecord[]): ConsentRecord | null {
  return currentExternalAiConsent(consents)
    ?? consents.find((record) => record.purpose === "external_ai" && record.withdrawn_at === null)
    ?? null;
}

function settingsNote(consents: readonly ConsentRecord[], record: ConsentRecord | null, withdraw: WithdrawState): string {
  if (record === null) return withdraw.kind === "withdrawn" ? "許可を取り消しました" : "許可していません";
  const recorded = `${formatConsentDate(record.recorded_at)} に許可`;
  return currentExternalAiConsent(consents) === null
    ? `${recorded}（説明が変わったため、次にAIを使うときにもう一度確認します）`
    : recorded;
}

export function ExternalAiConsentSettingsCard({
  userId,
  onUnauthorized,
}: {
  readonly userId: string;
  readonly onUnauthorized: () => void;
}) {
  const [state, setState] = useState<SettingsState>({ kind: "loading" });
  const [withdraw, setWithdraw] = useState<WithdrawState>({ kind: "idle" });
  useConsentList(`external-ai-consent-settings:${userId}`, onUnauthorized, setState);

  async function confirmWithdraw(consentId: string) {
    setWithdraw({ kind: "withdrawing", consentId });
    try {
      const result = await withdrawConsentRecord(consentId);
      if (result === "signed_out") {
        setWithdraw({ kind: "idle" });
        onUnauthorized();
        return;
      }
      if (result === "failed") {
        setWithdraw({ kind: "failed" });
        return;
      }
      setState((previous) => previous.kind === "ready"
        ? { kind: "ready", consents: previous.consents.filter((record) => record.id !== consentId) }
        : previous);
      setWithdraw({ kind: "withdrawn" });
    } catch {
      setWithdraw({ kind: "failed" });
    }
  }

  const consents = state.kind === "ready" ? state.consents : [];
  const record = activeExternalAiConsent(consents);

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
            <p className="settings-note" role="status">{settingsNote(consents, record, withdraw)}</p>
            {record === null ? null : withdraw.kind === "confirming" && withdraw.consentId === record.id ? (
              <div className="consent-records__confirm">
                <p>取り消すと、許可し直すまでAIを使えません。取り消しますか。</p>
                <button className="danger-button" type="button" onClick={() => void confirmWithdraw(record.id)}>許可を取り消す</button>
                <button className="secondary-button" type="button" onClick={() => setWithdraw({ kind: "idle" })}>やめる</button>
              </div>
            ) : (
              <button
                className="secondary-button"
                type="button"
                disabled={withdraw.kind === "withdrawing"}
                onClick={() => setWithdraw({ kind: "confirming", consentId: record.id })}
              >
                {withdraw.kind === "withdrawing" ? "取り消しています…" : "許可を取り消す"}
              </button>
            )}
            {withdraw.kind === "failed" ? (
              <p className="form-message form-message--error" role="alert">許可を取り消せませんでした。時間をおいて再度お試しください。</p>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
