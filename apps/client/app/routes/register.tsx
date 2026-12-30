import {
  CURRENT_CONSENT_VERSIONS,
  isPublicApiError,
  isRegistrationAcceptedResponse,
  type RegistrationAcceptedResponse,
  REGISTRATION_LIMITS,
  validateRegistrationInput,
} from "@minori/contracts";
import { useState, type FormEvent, type ReactNode } from "react";

import { restoreSession, type SessionState } from "../app-shell-model";
import { UpdateRequiredGate } from "../app-update/update-required-gate";
import { ConsentCheckbox } from "../consent/components";
import { PhraseText } from "../phrase-text";
import { SupportNote } from "../support/support-note";
import { readBoundedJson } from "../bounded-json.js";
import { postAuth } from "../platform/api-client.js";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import {
  REGISTER_PANEL_TITLE_ID,
  registerPanelFor,
  showsRegistrationIntro,
  type RegisterAccount,
  type RegisterPanel,
} from "../register-panel";
import { apiFetch } from "../platform/api-fetch.js";
import { BrandLink } from "../brand-mark";
import { CheckMark } from "../check-mark";
import { MaintenanceScreen } from "../maintenance/maintenance-screen";

const REGISTRATION_RESPONSE_LIMITS = {
  maxBytes: 4 * 1024,
  tooLargeError: "REGISTRATION_RESPONSE_TOO_LARGE",
  missingBodyError: "REGISTRATION_RESPONSE_MISSING",
};

const VERIFICATION_EMAIL_RESPONSE_LIMITS = {
  maxBytes: 4 * 1024,
  tooLargeError: "VERIFICATION_EMAIL_RESPONSE_TOO_LARGE",
  missingBodyError: "VERIFICATION_EMAIL_RESPONSE_MISSING",
};

type SubmissionState =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "error"; message: string }
  | {
      kind: "accepted";
      message: string;
      email: string;
      emailDelivery: RegistrationAcceptedResponse["emailDelivery"];
      resendAvailable: boolean;
      resendMessage?: string;
    };

export function meta() {
  return [
    { title: "アカウント登録 | minori" },
    {
      name: "description",
      content: "minoriのメールアドレスとパスワードによるアカウント登録",
    },
  ];
}

function RegistrationForm() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [consented, setConsented] = useState(false);
  const [submission, setSubmission] = useState<SubmissionState>({
    kind: "idle",
  });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validateRegistrationInput({
      name,
      email,
      password,
      ...(consented ? { consents: CURRENT_CONSENT_VERSIONS } : {}),
    });
    if (!validation.ok) {
      setSubmission({ kind: "error", message: validation.message });
      return;
    }

    setSubmission({ kind: "submitting" });
    try {
      const response = await postAuth("sign-up/email", validation.value);
      const body = await readBoundedJson(response, REGISTRATION_RESPONSE_LIMITS);
      if (!response.ok || !isRegistrationAcceptedResponse(body)) {
        const message = isPublicApiError(body)
          ? body.message
          : "登録を受け付けられませんでした。時間をおいて再度お試しください。";
        setSubmission({ kind: "error", message });
        return;
      }

      setPassword("");
      setSubmission({
        kind: "accepted",
        message: body.message,
        email: validation.value.email,
        emailDelivery: body.emailDelivery,
        resendAvailable: body.resendAvailable,
      });
    } catch {
      setSubmission({
        kind: "error",
        message: "通信できませんでした。接続を確認して再度お試しください。",
      });
    }
  }

  async function resend() {
    if (submission.kind !== "accepted" || !submission.resendAvailable) return;
    const current = submission;
    setSubmission({ ...current, resendMessage: "再送を受け付けています…" });
    try {
      const response = await postAuth("send-verification-email", { email: current.email, returnTo: "/" });
      const body = await readBoundedJson(response, VERIFICATION_EMAIL_RESPONSE_LIMITS);
      if (!response.ok) {
        setSubmission({
          ...current,
          resendMessage: isPublicApiError(body)
            ? body.message
            : "再送を受け付けられませんでした。",
        });
        return;
      }
      setSubmission({
        ...current,
        resendMessage: current.emailDelivery === "email"
          ? "再送を受け付けました。新しいメールが届いたら、そのリンクを開いてください。"
          : "新しい確認手段を発行しました。古いリンクは利用できません。",
      });
    } catch {
      setSubmission({
        ...current,
        resendMessage: "通信できませんでした。接続を確認してください。",
      });
    }
  }

  return (
    <>
      <div className="panel-heading">
        <h2 id={REGISTER_PANEL_TITLE_ID}>アカウントを作成</h2>
        <p>登録は無料です。実名でなくても構いません。</p>
      </div>

      <form onSubmit={submit} noValidate>
        <label htmlFor="name">お名前</label>
        <input
          id="name"
          name="name"
          type="text"
          autoComplete="name"
          maxLength={REGISTRATION_LIMITS.nameMaxLength}
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="例：みのり先生"
          disabled={submission.kind === "submitting"}
          required
        />

        <label htmlFor="email">メールアドレス</label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          maxLength={REGISTRATION_LIMITS.emailMaxLength}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@example.com"
          disabled={submission.kind === "submitting"}
          required
        />

        <div className="label-row">
          <label htmlFor="password">パスワード</label>
          <span>{REGISTRATION_LIMITS.passwordMinLength}文字以上</span>
        </div>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={REGISTRATION_LIMITS.passwordMinLength}
          maxLength={REGISTRATION_LIMITS.passwordMaxLength}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          disabled={submission.kind === "submitting"}
          required
        />

        <fieldset className="registration-consent">
          <legend>利用規約とプライバシーポリシー</legend>
          <ConsentCheckbox
            checked={consented}
            disabled={submission.kind === "submitting"}
            onChange={setConsented}
          />
        </fieldset>

        {submission.kind === "error" ? (
          <p className="form-message form-message--error" role="alert">
            {submission.message}
          </p>
        ) : null}
        {submission.kind === "accepted" ? (
          <div className="form-message form-message--accepted" role="status">
            <strong>登録を受け付けました</strong>
            <p>{submission.message}</p>
            {submission.resendAvailable ? (
              <>
                <button className="secondary-button" type="button" onClick={resend}>
                  確認メールを再送
                </button>
                {submission.resendMessage ? <p>{submission.resendMessage}</p> : null}
              </>
            ) : (
              <p>確認メールの再送も、メール配送の準備完了後に利用できます。</p>
            )}
          </div>
        ) : null}

        <button type="submit" disabled={submission.kind === "submitting"}>
          {submission.kind === "submitting"
            ? "安全に登録しています…"
            : "アカウントを作成"}
        </button>
      </form>

      <p className="availability-note">
        登録すると、メールアドレスの確認方法をこの画面に表示します。
        <br />登録済みの場合は <a href="/login">ログイン</a> へ進んでください。
      </p>
    </>
  );
}

function ignoreAbortedRestore(): void {}

function useRegisterPanel(): Readonly<{ panel: RegisterPanel; retry: () => void }> {
  const [session, setSession] = useState<SessionState>({ kind: "restoring" });
  const [attempt, setAttempt] = useState(0);
  useKeyedSubscription(JSON.stringify(["register-session", attempt]), (signal) => {
    restoreSession(apiFetch, signal).then((next) => {
      if (!signal.aborted) setSession(next);
    }, ignoreAbortedRestore);
  });
  return {
    panel: registerPanelFor(session),
    retry: () => {
      setSession({ kind: "restoring" });
      setAttempt((current) => current + 1);
    },
  };
}

function SessionNotice({ children }: { children: ReactNode }) {
  return (
    <div className="session-panel">
      {children}
      <a className="primary-link" href="/">ホームへ進む</a>
      <p className="availability-note">
        別のアカウントを作るときは、<a href="/login">ログイン画面</a>でログアウトしてから登録してください。
      </p>
    </div>
  );
}

function SignedInPanel({ account }: { account: RegisterAccount }) {
  return (
    <SessionNotice>
      <p className="step-label">ログイン中</p>
      <h2 id={REGISTER_PANEL_TITLE_ID}>{account.name}さん</h2>
      <p className="session-email">{account.email}</p>
      <p>このブラウザはすでにログインしています。新しいアカウントを作らずに、そのまま使えます。</p>
    </SessionNotice>
  );
}

function ConsentPendingPanel() {
  return (
    <SessionNotice>
      <p className="step-label">同意待ち</p>
      <h2 id={REGISTER_PANEL_TITLE_ID}>ログインしています</h2>
      <p>利用規約とプライバシーポリシーへの同意が残っています。ホームで同意すると使えます。</p>
    </SessionNotice>
  );
}

function DeletionPendingPanel() {
  return (
    <SessionNotice>
      <p className="step-label">削除の手続き中</p>
      <h2 id={REGISTER_PANEL_TITLE_ID}>ログインしています</h2>
      <p>このアカウントは削除の手続き中です。ホームで削除を取り消せます。</p>
    </SessionNotice>
  );
}

function RegisterPanelBody({ panel }: { panel: Exclude<RegisterPanel, { kind: "maintenance" | "update_required" }> }) {
  switch (panel.kind) {
    case "checking":
      return (
        <div className="session-restoring" role="status" aria-live="polite">
          <p className="step-label">確認中</p>
          <h2 id={REGISTER_PANEL_TITLE_ID}>ログイン状態を確認しています…</h2>
        </div>
      );
    case "signed_in":
      return <SignedInPanel account={panel.account} />;
    case "consent_pending":
      return <ConsentPendingPanel />;
    case "deletion_pending":
      return <DeletionPendingPanel />;
    case "form":
      return <RegistrationForm />;
  }
}

export default function Register() {
  const { panel, retry } = useRegisterPanel();
  if (panel.kind === "maintenance") return <MaintenanceScreen onRetry={retry} />;
  if (panel.kind === "update_required") return <UpdateRequiredGate />;
  return (
    <main className="registration-shell">
      <section className="registration-intro" aria-labelledby="page-title">
        <BrandLink size="large" />
        <p className="eyebrow">はじめの一歩</p>
        <h1 id="page-title">
          <PhraseText phrases={["毎日の", "ことばを、"]} />
          <span><PhraseText phrases={["安心して", "育てる。"]} /></span>
        </h1>
        {showsRegistrationIntro(panel) ? (
          <>
            <p className="lede">
              まずはアカウントを作成します。メールアドレスの確認が終わるまで、
              園への参加やAI機能は利用できません。
            </p>
            <div className="security-note">
              <CheckMark className="security-note__check" />
              <p>
                パスワードは{REGISTRATION_LIMITS.passwordMinLength}文字以上。登録直後にログイン状態にはなりません。
              </p>
            </div>
          </>
        ) : null}
        <SupportNote />
      </section>

      <section className="registration-panel" aria-labelledby={REGISTER_PANEL_TITLE_ID}>
        <RegisterPanelBody panel={panel} />
      </section>
    </main>
  );
}
