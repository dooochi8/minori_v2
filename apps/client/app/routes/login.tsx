import {
  isAuthenticatedSessionResponse,
  isPublicApiError,
  REGISTRATION_LIMITS,
  validateSignInInput,
  type AuthenticatedSessionResponse,
} from "@minori/contracts";
import { useEffect, useState, type FormEvent } from "react";
import { resetSharedSessionActivityTracker } from "../app-shell-model";

type AuthState =
  | { kind: "restoring" }
  | { kind: "signed_out"; message?: string }
  | { kind: "submitting" }
  | { kind: "error"; message: string }
  | {
      kind: "authenticated";
      session: AuthenticatedSessionResponse;
      busy?: boolean;
      message?: string;
    };

export function meta() {
  return [
    { title: "ログイン | minori" },
    { name: "description", content: "minoriへ安全にログインします" },
  ];
}

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [reauthPassword, setReauthPassword] = useState("");
  const [authState, setAuthState] = useState<AuthState>({ kind: "restoring" });

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/auth/get-session", {
          credentials: "same-origin",
          signal: controller.signal,
        });
        const body: unknown = await response.json();
        if (response.ok && isAuthenticatedSessionResponse(body)) {
          setAuthState({ kind: "authenticated", session: body });
        } else {
          setAuthState({ kind: "signed_out" });
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setAuthState({ kind: "error", message: "Sessionを確認できませんでした。再度お試しください。" });
      }
    })();
    return () => controller.abort();
  }, []);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = validateSignInInput({ email, password });
    if (!input) {
      setAuthState({ kind: "error", message: "メールアドレスと12文字以上のパスワードを確認してください。" });
      return;
    }
    setAuthState({ kind: "submitting" });
    try {
      const response = await fetch("/api/auth/sign-in/email", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      const body: unknown = await response.json();
      if (!response.ok || !isAuthenticatedSessionResponse(body)) {
        setAuthState({
          kind: "error",
          message: isPublicApiError(body)
            ? body.message
            : "ログインできませんでした。",
        });
        return;
      }
      resetSharedSessionActivityTracker();
      setPassword("");
      setAuthState({ kind: "authenticated", session: body });
    } catch {
      setAuthState({ kind: "error", message: "通信できませんでした。接続を確認してください。" });
    }
  }

  async function signOut() {
    if (authState.kind !== "authenticated") return;
    const current = authState;
    setAuthState({ kind: "authenticated", session: current.session, busy: true });
    try {
      const response = await fetch("/api/auth/sign-out", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        setAuthState({
          ...current,
          message: isPublicApiError(body) ? body.message : "ログアウトできませんでした。",
        });
        return;
      }
      resetSharedSessionActivityTracker();
      setReauthPassword("");
      setAuthState({ kind: "signed_out", message: "ログアウトしました。" });
    } catch {
      setAuthState({ ...current, message: "通信できませんでした。接続を確認してください。" });
    }
  }

  async function revokeAll(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (reauthPassword.length < REGISTRATION_LIMITS.passwordMinLength) return;
    if (authState.kind !== "authenticated") return;
    const current = authState;
    setAuthState({ kind: "authenticated", session: current.session, busy: true });
    try {
      const response = await fetch("/api/auth/revoke-all", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: reauthPassword }),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        setAuthState({
          ...current,
          message: isPublicApiError(body) ? body.message : "全端末からログアウトできませんでした。",
        });
        return;
      }
      resetSharedSessionActivityTracker();
      setReauthPassword("");
      setAuthState({ kind: "signed_out", message: "すべての端末からログアウトしました。" });
    } catch {
      setAuthState(current);
    }
  }

  const busy =
    authState.kind === "submitting" ||
    (authState.kind === "authenticated" && authState.busy === true);

  return (
    <main className="registration-shell login-shell">
      <section className="registration-intro" aria-labelledby="page-title">
        <a className="brand" href="/">minori</a>
        <p className="eyebrow">WELCOME BACK</p>
        <h1 id="page-title">ことばを育てる場所へ、<span>おかえりなさい。</span></h1>
        <p className="lede">確認済みのメールアドレスでログインしてください。SessionはこのブラウザのHttpOnly Cookieで安全に復元します。</p>
      </section>

      <section className="registration-panel" aria-labelledby="login-title">
        {authState.kind === "restoring" ? (
          <div className="session-restoring" role="status" aria-live="polite">
            <p className="step-label">SESSION</p>
            <h2 id="login-title">ログイン状態を確認しています…</h2>
          </div>
        ) : authState.kind === "authenticated" ? (
          <div className="session-panel">
            <p className="step-label">SIGNED IN</p>
            <h2 id="login-title">{authState.session.user.name}さん</h2>
            <p className="session-email">{authState.session.user.email}</p>
            {authState.message ? (
              <p className="form-message form-message--error" role="alert">{authState.message}</p>
            ) : null}
            <button type="button" onClick={signOut} disabled={busy}>この端末からログアウト</button>
            <form className="revoke-form" onSubmit={revokeAll}>
              <label htmlFor="reauth-password">すべての端末からログアウト</label>
              <p>重要な操作のため、現在のパスワードを再入力してください。</p>
              <input
                id="reauth-password"
                type="password"
                autoComplete="current-password"
                minLength={REGISTRATION_LIMITS.passwordMinLength}
                maxLength={REGISTRATION_LIMITS.passwordMaxLength}
                value={reauthPassword}
                onChange={(event) => setReauthPassword(event.target.value)}
                disabled={busy}
                required
              />
              <button className="secondary-button" type="submit" disabled={busy || reauthPassword.length < REGISTRATION_LIMITS.passwordMinLength}>すべてのSessionを失効</button>
            </form>
          </div>
        ) : (
          <>
            <div className="panel-heading">
              <p className="step-label">ACCOUNT</p>
              <h2 id="login-title">ログイン</h2>
              <p>メール確認が完了したアカウントを利用できます。</p>
            </div>
            <form onSubmit={signIn} noValidate>
              <label htmlFor="email">メールアドレス</label>
              <input id="email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} disabled={busy} required />
              <label htmlFor="password">パスワード</label>
              <input id="password" type="password" autoComplete="current-password" minLength={REGISTRATION_LIMITS.passwordMinLength} maxLength={REGISTRATION_LIMITS.passwordMaxLength} value={password} onChange={(event) => setPassword(event.target.value)} disabled={busy} required />
              {authState.kind === "error" ? <p className="form-message form-message--error" role="alert">{authState.message}</p> : null}
              {authState.kind === "signed_out" && authState.message ? <p className="form-message form-message--accepted" role="status">{authState.message}</p> : null}
              <button type="submit" disabled={busy}>{busy ? "ログインしています…" : "ログイン"}</button>
            </form>
            <p className="availability-note">アカウントをお持ちでない場合は <a href="/register">新規登録</a> へ進んでください。</p>
          </>
        )}
      </section>
    </main>
  );
}
