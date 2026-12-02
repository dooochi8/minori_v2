import {
  CURRENT_CONSENT_VERSIONS,
  isPublicApiError,
  isRegistrationAcceptedResponse,
  REGISTRATION_LIMITS,
  validateRegistrationInput,
} from "@minori/contracts";
import { useState, type FormEvent } from "react";

import { ConsentDocumentLinks } from "../consent/components";

type SubmissionState =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "error"; message: string }
  | {
      kind: "accepted";
      message: string;
      email: string;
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

export default function Register() {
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
      const response = await fetch("/api/auth/sign-up/email", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(validation.value),
      });
      const body: unknown = await response.json();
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
      const response = await fetch("/api/auth/send-verification-email", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: current.email, returnTo: "/" }),
      });
      const body: unknown = await response.json();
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
        resendMessage: "新しい確認手段を発行しました。古いリンクは利用できません。",
      });
    } catch {
      setSubmission({
        ...current,
        resendMessage: "通信できませんでした。接続を確認してください。",
      });
    }
  }

  return (
    <main className="registration-shell">
      <section className="registration-intro" aria-labelledby="page-title">
        <a className="brand" href="/">
          minori
        </a>
        <p className="eyebrow">はじめの一歩</p>
        <h1 id="page-title">
          毎日のことばを、
          <span>安心して育てる。</span>
        </h1>
        <p className="lede">
          まずはアカウントを作成します。メールアドレスの確認が終わるまで、
          園への参加やAI機能は利用できません。
        </p>
        <div className="security-note">
          <span aria-hidden="true">✓</span>
          <p>
            パスワードは12文字以上。登録直後にログイン状態にはなりません。
          </p>
        </div>
      </section>

      <section className="registration-panel" aria-labelledby="form-title">
        <div className="panel-heading">
          <p className="step-label">STEP 1 / ACCOUNT</p>
          <h2 id="form-title">アカウントを作成</h2>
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
            <ConsentDocumentLinks />
            <label className="consent-check">
              <input
                type="checkbox"
                name="consent"
                checked={consented}
                onChange={(event) => setConsented(event.target.checked)}
                disabled={submission.kind === "submitting"}
                required
              />
              <span>利用規約とプライバシーポリシーに同意します</span>
            </label>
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
              : "確認待ちアカウントを作成"}
          </button>
        </form>

        <p className="availability-note">
          現在は確認メール配送の準備中です。登録後も「送信済み」とは表示しません。
          <br />登録済みの場合は <a href="/login">ログイン</a> へ進んでください。
        </p>
      </section>
    </main>
  );
}
