import {
  AI_KEY_MAX_LENGTH,
  AI_KEY_PASSWORD_MAX_LENGTH,
  decodeAiKeyRegistration,
  type AiKeyProvider,
  type ManagedAiKey,
  type ManagedAiKeySettings,
  type RegisteredAiKey,
} from "@minori/contracts";
import { useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { useLocation } from "react-router";

import { AI_APPS } from "../app-shell-model";
import { formatJstDateTime } from "../jst-time";
import { useFocusOnChange } from "../platform/use-focus-on-change";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { ROLE_LABELS } from "../role-labels";
import {
  AI_KEY_FAILURE_MESSAGES,
  AI_KEY_FAILURE_NOTES,
  AI_KEY_FEATURE_IDS,
  AI_KEY_GUIDE_LINKS,
  AI_KEY_PROVIDER_NAMES,
  AI_KEY_SETTINGS_ID,
  AI_KEY_STATUS_LABELS,
  type AiKeyFailureReason,
} from "./copy";
import {
  aiKeyFailureKeepsEnteredKey,
  aiKeyFailureNeedsReload,
  deleteAiKey,
  fetchAiKeySettings,
  recheckAiKey,
  registerAiKey,
  type AiKeyChangeResult,
} from "./model";
import "./styles.css";

type LoadState = Readonly<{ kind: "loading" | "unavailable" }> | Readonly<{ kind: "ready"; settings: ManagedAiKeySettings }>;

type Step =
  | Readonly<{ kind: "idle"; notice: string | null; error: string | null }>
  | Readonly<{ kind: "rechecking" }>
  | Readonly<{ kind: "registering" | "deleting"; sending: boolean; error: string | null }>;

const UNTOUCHED: Step = { kind: "idle", notice: null, error: null };

function featureNames(provider: AiKeyProvider): string {
  const ids: readonly string[] = AI_KEY_FEATURE_IDS[provider];
  return AI_APPS.filter((app) => ids.includes(app.id)).map((app) => app.name).join("、");
}

function takeValue(field: RefObject<HTMLInputElement | null>): string {
  const input = field.current;
  if (input === null) return "";
  const { value } = input;
  input.value = "";
  return value;
}

function PasswordField({ id, fieldRef, accountEmail }: {
  readonly id: string;
  readonly fieldRef: RefObject<HTMLInputElement | null>;
  readonly accountEmail: string;
}) {
  return (
    <>
      <input type="text" autoComplete="username" value={accountEmail} readOnly hidden />
      <label htmlFor={id}>minoriのパスワード</label>
      <input id={id} ref={fieldRef} type="password" autoComplete="current-password" maxLength={AI_KEY_PASSWORD_MAX_LENGTH} />
    </>
  );
}

function KeyForm({ sending, error, submitLabel, sendingLabel, danger, onSubmit, onCancel, children }: {
  readonly sending: boolean;
  readonly error: string | null;
  readonly submitLabel: string;
  readonly sendingLabel: string;
  readonly danger: boolean;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
  readonly children: ReactNode;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sending) onSubmit();
  }
  return (
    <form className="ai-key-form" onSubmit={submit} noValidate>
      <fieldset disabled={sending}>
        {children}
        {error === null ? null : <p className="form-message form-message--error" role="alert">{error}</p>}
        <div className="ai-key-actions">
          <button className={danger ? "danger-button" : undefined} type="submit">{sending ? sendingLabel : submitLabel}</button>
          <button className="secondary-button" type="button" onClick={onCancel}>やめる</button>
        </div>
      </fieldset>
    </form>
  );
}

function GuideLinks({ provider }: { readonly provider: AiKeyProvider }) {
  return (
    <ul className="ai-key-links">
      {AI_KEY_GUIDE_LINKS[provider].map(({ label, href }) => (
        <li key={href}><a href={href} target="_blank" rel="noreferrer">{label}</a></li>
      ))}
    </ul>
  );
}

function RegisteredDetails({ registered }: { readonly registered: RegisteredAiKey }) {
  const { last_failure: failure } = registered;
  return (
    <>
      <dl className="profile-list ai-key-details">
        <div><dt>登録した日時</dt><dd>{formatJstDateTime(registered.registered_at)}</dd></div>
        <div><dt>登録した人</dt><dd>{registered.registered_by_name ?? "退会した人"}</dd></div>
        <div><dt>最後に確かめた日時</dt><dd>{formatJstDateTime(registered.confirmed_at)}</dd></div>
      </dl>
      {failure === null ? null : (
        <p className="ai-key-failure">
          <strong>{formatJstDateTime(failure.at)}の失敗</strong>
          {AI_KEY_FAILURE_NOTES[failure.kind]}{registered.status === "usable" ? "この知らせは、次に生成できるまで残ります。" : null}
        </p>
      )}
    </>
  );
}

function AiKeyRow({ organizationId, managed, canChange, registrationOpen, accountEmail, onChanged, onReload, onSessionRecheck }: {
  readonly organizationId: string;
  readonly managed: ManagedAiKey;
  readonly canChange: boolean;
  readonly registrationOpen: boolean;
  readonly accountEmail: string;
  readonly onChanged: (key: ManagedAiKey) => void;
  readonly onReload: () => void;
  readonly onSessionRecheck: () => void;
}) {
  const { provider } = managed;
  const name = AI_KEY_PROVIDER_NAMES[provider];
  const registered = managed.status === "unregistered" ? null : managed;
  const [step, setStep] = useState<Step>(UNTOUCHED);
  const [paidConfirmed, setPaidConfirmed] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const keyRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const fieldId = (field: string) => `ai-key-${provider}-${field}`;

  useFocusOnChange(step.kind, () => {
    if (step.kind === "registering") return keyRef.current;
    if (step.kind === "deleting") return passwordRef.current;
    return step.kind === "rechecking" || step === UNTOUCHED ? null : titleRef.current;
  });

  function open(kind: "registering" | "deleting") {
    setPaidConfirmed(false);
    setStep({ kind, sending: false, error: null });
  }

  function close(notice: string | null, error: string | null = null) {
    setStep({ kind: "idle", notice, error });
  }

  function fail(reason: AiKeyFailureReason, retry: ((error: string) => Step) | null) {
    const message = AI_KEY_FAILURE_MESSAGES[reason];
    if (aiKeyFailureNeedsReload(reason)) {
      close(null, message);
      onReload();
      return;
    }
    if (retry === null) {
      close(null, message);
      return;
    }
    setStep(retry(message));
  }

  function settle(result: AiKeyChangeResult, notice: (key: ManagedAiKey) => string | null, retry: ((error: string) => Step) | null) {
    switch (result.kind) {
      case "changed":
        close(notice(result.key));
        onChanged(result.key);
        return;
      case "session_changed":
        close(null);
        onSessionRecheck();
        return;
      case "failed":
        fail(result.reason, retry);
    }
  }

  async function register() {
    const retry = (error: string): Step => ({ kind: "registering", sending: false, error });
    const apiKey = keyRef.current?.value ?? "";
    if (apiKey.trim() === "") return setStep(retry("APIキーを貼り付けてください。"));
    if (passwordRef.current?.value === "") return setStep(retry("minoriのパスワードを入力してください。"));
    const decoded = decodeAiKeyRegistration(provider, {
      password: passwordRef.current?.value, api_key: apiKey, expected_credential_id: registered?.credential_id ?? null,
      ...(provider === "google" ? { paid_key_confirmed: paidConfirmed } : {}),
    });
    if (!decoded.ok) return setStep(retry(AI_KEY_FAILURE_MESSAGES[decoded.code]));
    takeValue(passwordRef);
    setStep({ kind: "registering", sending: true, error: null });
    const result = await registerAiKey(organizationId, provider, decoded.request);
    if (result.kind !== "failed" || !aiKeyFailureKeepsEnteredKey(result.reason)) takeValue(keyRef);
    settle(result, () => `${name}のキーを登録しました。確かめたのは、キーでモデルの一覧を取れることだけです。支払いの状態と生成の権限は、最初の生成で分かります。`, retry);
  }

  async function remove(expectedCredentialId: string) {
    const retry = (error: string): Step => ({ kind: "deleting", sending: false, error });
    const password = takeValue(passwordRef);
    if (password === "") return setStep(retry("minoriのパスワードを入力してください。"));
    setStep({ kind: "deleting", sending: true, error: null });
    const result = await deleteAiKey(organizationId, provider, { password, expected_credential_id: expectedCredentialId });
    settle(result, () => `${name}のキーをminoriから消しました。AI事業者の画面でも、このキーを無効にしてください。`, retry);
  }

  async function recheck(expectedCredentialId: string) {
    setStep({ kind: "rechecking" });
    const result = await recheckAiKey(organizationId, provider, { expected_credential_id: expectedCredentialId });
    settle(result, (key) => key.status === "usable" ? `${name}のキーを確かめました。いまも使えます。` : null, null);
  }

  return (
    <li className="ai-key-row">
      <div className="ai-key-row__heading">
        <h3 ref={titleRef} tabIndex={-1} aria-describedby={fieldId("status")}>{name}</h3>
        <span id={fieldId("status")} className="ai-key-status" data-status={managed.status}>{AI_KEY_STATUS_LABELS[managed.status]}</span>
      </div>
      <p className="settings-note">{featureNames(provider)}で使います。</p>
      {registered === null ? null : <RegisteredDetails registered={registered} />}
      {step.kind === "idle" && step.notice !== null ? <p className="form-message form-message--accepted" role="status">{step.notice}</p> : null}
      {step.kind === "idle" && step.error !== null ? <p className="form-message form-message--error" role="alert">{step.error}</p> : null}
      {canChange && (step.kind === "idle" || step.kind === "rechecking") ? (
        <div className="ai-key-actions">
          {registrationOpen && registered !== null ? (
            <button className="secondary-button" type="button" disabled={step.kind === "rechecking"} onClick={() => void recheck(registered.credential_id)}>
              {step.kind === "rechecking" ? "確かめています…" : "確かめ直す"}
            </button>
          ) : null}
          {registrationOpen ? (
            <button className="secondary-button" type="button" disabled={step.kind === "rechecking"} onClick={() => open("registering")}>
              {registered === null ? `${name}のキーを登録する` : "差し替える"}
            </button>
          ) : null}
          {registered === null ? null : (
            <button className="secondary-button" type="button" disabled={step.kind === "rechecking"} onClick={() => open("deleting")}>削除する</button>
          )}
        </div>
      ) : null}
      {step.kind === "registering" ? (
        <KeyForm sending={step.sending} error={step.error} submitLabel="確かめて登録する" sendingLabel="AI事業者に確かめています…" danger={false}
          onSubmit={() => void register()} onCancel={() => close(null)}>
          <p>園で契約した、minori専用のキーを使ってください。利用額の上限も、AI事業者の画面で決めておくと安心です。{registered === null ? null : "新しいキーを確かめられるまでは、いまのキーを使い続けます。"}</p>
          <GuideLinks provider={provider} />
          <label htmlFor={fieldId("value")}>{name}のAPIキー</label>
          <input id={fieldId("value")} ref={keyRef} className="ai-key-secret" type="text" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            maxLength={AI_KEY_MAX_LENGTH * 2} aria-describedby={fieldId("value-note")} />
          <p id={fieldId("value-note")} className="settings-note">登録したキーは、二度と表示しません。</p>
          {provider === "google" ? (
            <label className="ai-key-paid">
              <input type="checkbox" checked={paidConfirmed} onChange={(event) => setPaidConfirmed(event.currentTarget.checked)} />
              <span>請求先を設定した有料のキーです。無料のキーでは、入力がGoogleの製品の改善に使われ、人が読むことがあります。</span>
            </label>
          ) : null}
          <PasswordField id={fieldId("password")} fieldRef={passwordRef} accountEmail={accountEmail} />
        </KeyForm>
      ) : null}
      {step.kind === "deleting" && registered !== null ? (
        <KeyForm sending={step.sending} error={step.error} submitLabel="キーを削除する" sendingLabel="削除しています…" danger
          onSubmit={() => void remove(registered.credential_id)} onCancel={() => close(null)}>
          <p>すぐに消え、元に戻せません。登録し直すまで、この園では{featureNames(provider)}を生成できません。</p>
          <PasswordField id={fieldId("password")} fieldRef={passwordRef} accountEmail={accountEmail} />
        </KeyForm>
      ) : null}
    </li>
  );
}

export function AiKeySettingsCard({ organizationId, gardenName, accountEmail, onSessionRecheck }: {
  readonly organizationId: string;
  readonly gardenName: string;
  readonly accountEmail: string;
  readonly onSessionRecheck: () => void;
}) {
  const [load, setLoad] = useState<LoadState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const { hash } = useLocation();

  useKeyedSubscription(JSON.stringify(["ai-keys", organizationId, attempt]), (signal) => {
    fetchAiKeySettings(organizationId, signal).then((result) => {
      if (signal.aborted) return;
      if (result.kind === "session_changed") onSessionRecheck();
      else setLoad(result);
    }).catch(() => {
      if (!signal.aborted) setLoad({ kind: "unavailable" });
    });
  });
  useFocusOnChange(hash, () => hash === `#${AI_KEY_SETTINGS_ID}` ? titleRef.current : null);

  function showChanged(changed: ManagedAiKey) {
    setLoad((current) => current.kind !== "ready" ? current : {
      kind: "ready",
      settings: { ...current.settings, providers: current.settings.providers.map((key) => key.provider === changed.provider ? changed : key) },
    });
  }

  return (
    <section className="settings-card ai-key-card" id={AI_KEY_SETTINGS_ID} aria-labelledby="ai-keys-title">
      <div>
        <h2 id="ai-keys-title" ref={titleRef} tabIndex={-1}>AIのAPIキー</h2>
        <p>{gardenName}が契約したClaudeとGeminiのキーを登録します。AIの料金は、園とAI事業者の契約で園に請求されます。片方だけでも、そのキーで動くAppは使えます。</p>
        {load.kind === "loading" ? <p className="settings-note" role="status">キーの状態を確認しています…</p> : null}
        {load.kind === "unavailable" ? (
          <>
            <p className="form-message form-message--error" role="alert">キーの状態を表示できません。</p>
            <button className="secondary-button settings-card__link" type="button" onClick={() => {
              setLoad({ kind: "loading" });
              setAttempt((value) => value + 1);
            }}>もう一度取得する</button>
          </>
        ) : null}
        {load.kind === "ready" ? (
          <>
            {load.settings.can_change ? null : <p className="settings-note">キーを登録・変更できるのは{ROLE_LABELS.owner}だけです。</p>}
            {load.settings.can_change && !load.settings.registration_open ? <p className="settings-note" role="status">いまはキーの登録を受け付けていません。{load.settings.providers.some((managed) => managed.status !== "unregistered") ? "登録済みのキーの削除だけができます。" : null}</p> : null}
            <ul className="ai-key-rows">
              {load.settings.providers.map((managed) => (
                <AiKeyRow
                  key={managed.provider}
                  organizationId={organizationId}
                  managed={managed}
                  canChange={load.settings.can_change}
                  registrationOpen={load.settings.registration_open}
                  accountEmail={accountEmail}
                  onChanged={showChanged}
                  onReload={() => setAttempt((value) => value + 1)}
                  onSessionRecheck={onSessionRecheck}
                />
              ))}
            </ul>
            {load.settings.can_change ? <p className="settings-note">キーが登録した人の個人の契約なら、その人が園を離れる前に差し替えてください。</p> : null}
          </>
        ) : null}
      </div>
    </section>
  );
}
