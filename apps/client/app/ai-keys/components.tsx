import {
  AI_KEY_MAX_LENGTH,
  AI_KEY_PASSWORD_MAX_LENGTH,
  FEATURE_AI_KEY_PROVIDERS,
  decodeAiKeyRegistration,
  type AiKeyProvider,
  type ShownAiKey,
  type ShownRegisteredAiKey,
} from "@minori/contracts";
import { useReducer, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { useLocation } from "react-router";

import { OPENABLE_APPS } from "../app-shell-model";
import { formatJstDateTime } from "../jst-time";
import { isInsideNativeApp } from "../platform/native-app.js";
import { focusIsOutside, useFocusOnChange } from "../platform/use-focus-on-change";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { ROLE_LABELS } from "../role-labels";
import { INITIAL_AI_KEY_CARD, reduceAiKeyCard } from "./card-state";
import {
  AI_KEY_CONFIRMED_SCOPE,
  AI_KEY_FAILURE_MESSAGES,
  AI_KEY_GUIDE_LINKS,
  AI_KEY_PROVIDER_NAMES,
  AI_KEY_PLACE_COPY,
  AI_KEY_SETTINGS_ID,
  aiKeyFailureNote,
  aiKeyUnknownStatusNote,
  type AiKeyFailureReason,
  type AiKeySettingsPlace,
} from "./copy";
import {
  aiKeyFailureField,
  aiKeyFailureKeepsEnteredKey,
  aiKeyFailureNeedsReload,
  deleteAiKey,
  fetchAiKeySettings,
  recheckAiKey,
  registerAiKey,
  type AiKeyChangeResult,
  type AiKeyField,
} from "./model";
import { AiKeyStatusLabel } from "./status-label";
import "./styles.css";

interface FormFailure {
  readonly message: string;
  readonly field: AiKeyField;
}

interface FormProgress {
  readonly sending: boolean;
  readonly failure: FormFailure | null;
}

type Step =
  | Readonly<{ kind: "idle"; notice: string | null; error: string | null }>
  | Readonly<{ kind: "rechecking" }>
  | (Readonly<{ kind: "registering"; replacing: string | null }> & FormProgress)
  | (Readonly<{ kind: "deleting"; credentialId: string }> & FormProgress);

const PASSWORD_MISSING = "minoriのパスワードを入力してください。";
const UNTOUCHED: Step = { kind: "idle", notice: null, error: null };
const OPENED: FormProgress = { sending: false, failure: null };
const SENDING: FormProgress = { sending: true, failure: null };

function refused(message: string, field: AiKeyField): FormProgress {
  return { sending: false, failure: { message, field } };
}

function shownStep(step: Step, registered: ShownRegisteredAiKey | null): Step {
  return step.kind === "deleting" && !step.sending && step.credentialId !== registered?.credential_id
    ? { kind: "idle", notice: null, error: AI_KEY_FAILURE_MESSAGES.AI_KEY_CHANGED }
    : step;
}

function focusKey(step: Step): unknown {
  return step.kind === "registering" || step.kind === "deleting" ? step.failure ?? step.kind : step.kind;
}

function isJustOpened(step: Step): boolean {
  return (step.kind === "registering" || step.kind === "deleting") && !step.sending && step.failure === null;
}

function featureNames(provider: AiKeyProvider): string {
  return OPENABLE_APPS.filter((app) => FEATURE_AI_KEY_PROVIDERS[app.id] === provider).map((app) => app.name).join("、");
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

function KeyForm({ progress: { sending, failure }, submitLabel, sendingLabel, danger, onSubmit, onCancel, children }: {
  readonly progress: FormProgress;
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
        {failure === null ? null : <p className="form-message form-message--error" role="alert">{failure.message}</p>}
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

function RegisteredDetails({ registered, place }: { readonly registered: ShownRegisteredAiKey; readonly place: AiKeySettingsPlace }) {
  const { last_failure: failure } = registered;
  return (
    <>
      <dl className="profile-list ai-key-details">
        <div><dt>登録した日時</dt><dd>{formatJstDateTime(registered.registered_at)}</dd></div>
        <div><dt>登録した人</dt><dd>{registered.registered_by_name ?? "退会済み"}</dd></div>
        <div><dt>最後に確かめた日時</dt><dd>{formatJstDateTime(registered.confirmed_at)}</dd></div>
      </dl>
      {failure === null ? null : (
        <p className="ai-key-failure">
          <strong>{formatJstDateTime(failure.at)}の失敗</strong>
          {aiKeyFailureNote(failure.kind, registered.status, place)}
        </p>
      )}
    </>
  );
}

function AiKeyRow({ organizationId, managed, canChange, registrationOpen, place, accountEmail, onChanged, onReload, onSessionRecheck }: {
  readonly organizationId: string;
  readonly managed: ShownAiKey;
  readonly canChange: boolean;
  readonly registrationOpen: boolean;
  readonly place: AiKeySettingsPlace;
  readonly accountEmail: string;
  readonly onChanged: (key: ShownAiKey) => void;
  readonly onReload: () => void;
  readonly onSessionRecheck: () => void;
}) {
  const { provider } = managed;
  const name = AI_KEY_PROVIDER_NAMES[provider];
  const registered = managed.status === "unregistered" || managed.status === "unknown" ? null : managed;
  const isUnknownStatus = managed.status === "unknown";
  const [step, setStep] = useState<Step>(UNTOUCHED);
  const [paidConfirmed, setPaidConfirmed] = useState(false);
  const rowRef = useRef<HTMLLIElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const keyRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const paidRef = useRef<HTMLInputElement>(null);
  const shown = shownStep(step, registered);
  const canRegister = registrationOpen && place === "web" && !isUnknownStatus;
  const fieldId = (field: string) => `ai-key-${provider}-${field}`;

  useFocusOnChange(focusKey(shown), () => {
    if (step.kind === "rechecking" || step === UNTOUCHED || shown !== step) return null;
    if (!isJustOpened(step) && focusIsOutside(rowRef.current)) return null;
    if (step.kind === "idle") return titleRef.current;
    const fields = { key: keyRef, paid: paidRef, password: passwordRef } as const satisfies Record<AiKeyField, unknown>;
    return fields[step.failure?.field ?? (step.kind === "registering" ? "key" : "password")].current;
  });

  function openRegistration() {
    setPaidConfirmed(false);
    setStep({ kind: "registering", replacing: registered?.credential_id ?? null, ...OPENED });
  }

  function close(notice: string | null, error: string | null = null) {
    setStep({ kind: "idle", notice, error });
  }

  function fail(reason: AiKeyFailureReason, retry: ((progress: FormProgress) => Step) | null) {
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
    setStep(retry(refused(message, aiKeyFailureField(reason))));
  }

  function settle(result: AiKeyChangeResult, notice: (key: ShownAiKey) => string | null, retry: ((progress: FormProgress) => Step) | null) {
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

  async function register(replacing: string | null) {
    const current = registered?.credential_id ?? null;
    const registering = (progress: FormProgress): Step => ({ kind: "registering", replacing: current, ...progress });
    if (replacing !== current) return setStep(registering(refused(AI_KEY_FAILURE_MESSAGES.AI_KEY_CHANGED, "password")));
    const apiKey = keyRef.current?.value ?? "";
    if (apiKey.trim() === "") return setStep(registering(refused("APIキーを貼り付けてください。", "key")));
    if (passwordRef.current?.value === "") return setStep(registering(refused(PASSWORD_MISSING, "password")));
    const decoded = decodeAiKeyRegistration(provider, {
      password: passwordRef.current?.value, api_key: apiKey, expected_credential_id: current,
      ...(provider === "google" ? { paid_key_confirmed: paidConfirmed } : {}),
    });
    if (!decoded.ok) return setStep(registering(refused(AI_KEY_FAILURE_MESSAGES[decoded.code], aiKeyFailureField(decoded.code))));
    takeValue(passwordRef);
    setStep(registering(SENDING));
    const result = await registerAiKey(organizationId, provider, decoded.request);
    if (result.kind !== "failed" || !aiKeyFailureKeepsEnteredKey(result.reason)) takeValue(keyRef);
    settle(result, () => `${name}のキーを登録しました。${AI_KEY_CONFIRMED_SCOPE}`, registering);
  }

  async function remove(expectedCredentialId: string) {
    const deleting = (progress: FormProgress): Step => ({ kind: "deleting", credentialId: expectedCredentialId, ...progress });
    const password = takeValue(passwordRef);
    if (password === "") return setStep(deleting(refused(PASSWORD_MISSING, "password")));
    setStep(deleting(SENDING));
    const result = await deleteAiKey(organizationId, provider, { password, expected_credential_id: expectedCredentialId });
    settle(result, () => `${name}のキーをminoriから消しました。AI事業者の画面でも、このキーを無効にしてください。`, deleting);
  }

  async function recheck(expectedCredentialId: string) {
    setStep({ kind: "rechecking" });
    const result = await recheckAiKey(organizationId, provider, { expected_credential_id: expectedCredentialId });
    settle(result, (key) => key.status === "usable" ? `${name}のキーを確かめました。${AI_KEY_CONFIRMED_SCOPE}` : null, null);
  }

  return (
    <li ref={rowRef} className="ai-key-row">
      <div className="ai-key-row__heading">
        <h3 ref={titleRef} tabIndex={-1} aria-describedby={fieldId("status")}>{name}</h3>
        <AiKeyStatusLabel id={fieldId("status")} status={managed.status} />
      </div>
      <p className="settings-note">{featureNames(provider)}で使います。</p>
      {isUnknownStatus ? <p className="settings-note">{aiKeyUnknownStatusNote(place)}</p> : null}
      {registered === null ? null : <RegisteredDetails registered={registered} place={place} />}
      {shown.kind === "idle" && shown.notice !== null ? <p className="form-message form-message--accepted" role="status">{shown.notice}</p> : null}
      {shown.kind === "idle" && shown.error !== null ? <p className="form-message form-message--error" role="alert">{shown.error}</p> : null}
      {canChange && (canRegister || registered !== null) && (shown.kind === "idle" || shown.kind === "rechecking") ? (
        <div className="ai-key-actions">
          {registrationOpen && registered !== null ? (
            <button className="secondary-button" type="button" disabled={shown.kind === "rechecking"} onClick={() => void recheck(registered.credential_id)}>
              {shown.kind === "rechecking" ? "確かめています…" : "確かめ直す"}
            </button>
          ) : null}
          {canRegister ? (
            <button className="secondary-button" type="button" disabled={shown.kind === "rechecking"} onClick={() => openRegistration()}>
              {registered === null ? `${name}のキーを登録する` : "差し替える"}
            </button>
          ) : null}
          {registered === null ? null : (
            <button className="secondary-button" type="button" disabled={shown.kind === "rechecking"} onClick={() => setStep({ kind: "deleting", credentialId: registered.credential_id, ...OPENED })}>削除する</button>
          )}
        </div>
      ) : null}
      {shown.kind === "registering" ? (
        <KeyForm progress={shown} submitLabel="確かめて登録する" sendingLabel="AI事業者に確かめています…" danger={false}
          onSubmit={() => void register(shown.replacing)} onCancel={() => close(null)}>
          <p>園で契約した、minori専用のキーを使ってください。利用額の上限も、AI事業者の画面で決めておくと安心です。{registered === null ? null : "新しいキーを確かめられるまでは、いまのキーを使い続けます。"}</p>
          <GuideLinks provider={provider} />
          <label htmlFor={fieldId("value")}>{name}のAPIキー</label>
          <input id={fieldId("value")} ref={keyRef} className="ai-key-secret" type="text" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            maxLength={AI_KEY_MAX_LENGTH * 2} aria-describedby={fieldId("value-note")} data-1p-ignore="true" data-bwignore="true" data-lpignore="true" />
          <p id={fieldId("value-note")} className="settings-note">登録したキーは、二度と表示しません。</p>
          {provider === "google" ? (
            <label className="ai-key-paid">
              <input ref={paidRef} type="checkbox" checked={paidConfirmed} onChange={(event) => setPaidConfirmed(event.currentTarget.checked)} />
              <span>請求先を設定した有料のキーです。無料のキーでは、入力がGoogleの製品の改善に使われ、人が読むことがあります。</span>
            </label>
          ) : null}
          <PasswordField id={fieldId("password")} fieldRef={passwordRef} accountEmail={accountEmail} />
        </KeyForm>
      ) : null}
      {shown.kind === "deleting" ? (
        <KeyForm progress={shown} submitLabel="キーを削除する" sendingLabel="削除しています…" danger
          onSubmit={() => void remove(shown.credentialId)} onCancel={() => close(null)}>
          <p>すぐに消え、元に戻せません。登録し直すまで、この園では{featureNames(provider)}を生成できません。{registrationOpen ? AI_KEY_PLACE_COPY[place].registerAgain : null}</p>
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
  const [{ attempt, load, settings }, dispatch] = useReducer(reduceAiKeyCard, INITIAL_AI_KEY_CARD);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const { hash } = useLocation();
  const place = isInsideNativeApp() ? "app" : "web";
  const { purpose, registrationNote } = AI_KEY_PLACE_COPY[place];

  useKeyedSubscription(JSON.stringify(["ai-keys", organizationId, attempt]), (signal) => {
    fetchAiKeySettings(organizationId, signal).then((result) => {
      if (signal.aborted) return;
      if (result.kind === "session_changed") onSessionRecheck();
      else dispatch(result.kind === "ready" ? { type: "loaded", settings: result.settings } : { type: "load_failed" });
    }).catch(() => {
      if (!signal.aborted) dispatch({ type: "load_failed" });
    });
  });
  useFocusOnChange(hash, () => hash === `#${AI_KEY_SETTINGS_ID}` ? titleRef.current : null);

  function reload() {
    titleRef.current?.focus();
    dispatch({ type: "reload" });
  }

  return (
    <section className="settings-card ai-key-card" id={AI_KEY_SETTINGS_ID} aria-labelledby="ai-keys-title">
      <div>
        <h2 id="ai-keys-title" ref={titleRef} tabIndex={-1}>AIのAPIキー</h2>
        <p>{gardenName}が契約したClaudeとGemini{purpose}AIの料金は、園とAI事業者の契約で園に請求されます。片方だけでも、そのキーで動くAppは使えます。</p>
        {load === "loading" && settings === null ? <p className="settings-note" role="status">キーの状態を確認しています…</p> : null}
        {load === "loading" && settings !== null ? <p className="settings-note" role="status">最新の状態を取得しています…</p> : null}
        {load === "failed" ? (
          <>
            <p className="form-message form-message--error" role="alert">{settings === null ? "キーの状態を表示できません。" : "最新の状態を取得できません。下の表示は、前に取得した内容です。"}</p>
            <button className="secondary-button settings-card__link" type="button" onClick={reload}>もう一度取得する</button>
          </>
        ) : null}
        {settings === null ? null : (
          <>
            {settings.can_change ? null : <p className="settings-note">キーを登録・変更できるのは{ROLE_LABELS.owner}だけです。</p>}
            {settings.can_change && !settings.registration_open ? <p className="settings-note" role="status">いまはキーの登録を受け付けていません。{settings.providers.some(({ status }) => status !== "unregistered" && status !== "unknown") ? "登録済みのキーの削除だけができます。" : null}</p> : null}
            {settings.can_change && settings.registration_open && registrationNote !== null ? <p className="settings-note">{registrationNote}</p> : null}
            <ul className="ai-key-rows">
              {settings.providers.map((managed) => (
                <AiKeyRow
                  key={managed.provider}
                  organizationId={organizationId}
                  managed={managed}
                  canChange={settings.can_change}
                  registrationOpen={settings.registration_open}
                  place={place}
                  accountEmail={accountEmail}
                  onChanged={(key) => dispatch({ type: "key_changed", key })}
                  onReload={() => dispatch({ type: "reload" })}
                  onSessionRecheck={onSessionRecheck}
                />
              ))}
            </ul>
            {settings.can_change ? <p className="settings-note">{AI_KEY_PLACE_COPY[place].personalContract}</p> : null}
          </>
        )}
      </div>
    </section>
  );
}
