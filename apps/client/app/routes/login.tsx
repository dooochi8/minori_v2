import {
  isAppUpdateRequired,
  isAuthenticatedSessionResponse,
  isPublicApiError,
  isTwoFactorRequiredResponse,
  REGISTRATION_LIMITS,
  validateSignInInput,
  type AuthenticatedSessionResponse,
} from "@minori/contracts";
import { useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { isMaintenanceRejection, resetSharedSession, restoreSession } from "../app-shell-model";
import { SignOutButton } from "../app-shell";
import { DeletionPendingGate } from "../account-deletion/components";
import { UpdateRequiredGate } from "../app-update/update-required-gate";
import { ConsentGate } from "../consent/components";
import {
  OFFLINE_CLEANUP_ERROR_MESSAGE,
  cleanupSucceeded,
  deviceDraftCleanupPresentation,
  getSharedOfflineDraftLifecycle,
  ticketSucceeded,
  type OfflineDraftLifecycleTicket,
} from "../offline-lifecycle";
import { PhraseText } from "../phrase-text";
import { SupportNote } from "../support/support-note";
import { readBoundedJson } from "../bounded-json.js";
import { postAuth } from "../platform/api-client.js";
import { TwoFactorSignInStep } from "../two-factor/components";
import { apiFetch } from "../platform/api-fetch.js";
import { BrandLink } from "../brand-mark";
import { friendsMood, type Attention, type FriendsMood } from "../login-friends/friends-mood";
import { LoginFriends } from "../login-friends/login-friends";
import { MaintenanceScreen } from "../maintenance/maintenance-screen";

type AuthenticatedLanding = "show_session" | "go_home";

type SignOutProgress =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "failed"; message: string };

type AuthState =
  | { kind: "restoring" }
  | { kind: "signed_out"; message?: string }
  | { kind: "submitting"; step: "sending" | "accepted" }
  | { kind: "two_factor"; ticket: OfflineDraftLifecycleTicket; step: "verifying" | "accepted" }
  | { kind: "cleanup_failed"; message: string; landing: AuthenticatedLanding }
  | { kind: "error"; message: string }
  | { kind: "consent_required"; landing: AuthenticatedLanding }
  | { kind: "deletion_pending"; landing: AuthenticatedLanding }
  | { kind: "update_required" }
  | { kind: "maintenance"; landing: AuthenticatedLanding }
  | {
      kind: "authenticated";
      session: AuthenticatedSessionResponse;
      signOut: SignOutProgress;
    };

export function meta() {
  return [
    { title: "ログイン | minori" },
    { name: "description", content: "minoriへ安全にログインします" },
  ];
}

const LOGIN_RESPONSE_LIMITS = {
  maxBytes: 4 * 1024,
  tooLargeError: "LOGIN_RESPONSE_TOO_LARGE",
  missingBodyError: "LOGIN_RESPONSE_MISSING",
};

async function readOptionalErrorBody(response: Response): Promise<unknown> {
  try {
    return await readBoundedJson(response, LOGIN_RESPONSE_LIMITS);
  } catch {
    return null;
  }
}

const HOME_PATH = "/";

const MOOD_OF_STEP: Readonly<Record<"sending" | "verifying" | "accepted", FriendsMood>> = { sending: "sending", verifying: "watching", accepted: "delighted" };

const MOOD_OF_SIGN_OUT: Readonly<Record<SignOutProgress["kind"], FriendsMood>> = { idle: "resting", sending: "sending", failed: "puzzled" };

function moodOutsideFields(state: AuthState): FriendsMood {
  switch (state.kind) {
    case "submitting":
    case "two_factor":
      return MOOD_OF_STEP[state.step];
    case "authenticated":
      return MOOD_OF_SIGN_OUT[state.signOut.kind];
    case "error":
    case "cleanup_failed":
      return "puzzled";
    case "restoring":
    case "signed_out":
    case "consent_required":
    case "deletion_pending":
    case "update_required":
    case "maintenance":
      return "resting";
  }
}

export default function Login() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [reauthPassword, setReauthPassword] = useState("");
  const [authState, setAuthState] = useState<AuthState>({ kind: "restoring" });
  const [attention, setAttention] = useState<Attention>("none");
  const lifecycleRef = useRef(getSharedOfflineDraftLifecycle());
  const currentUserIdRef = useRef<string | null>(null);
  const operationRef = useRef(0);
  const restoreControllerRef = useRef<AbortController | null>(null);
  const pendingSignedOutMessageRef = useRef<string | undefined>(undefined);

  function watch(entered: "email" | "password") {
    const enter = () => setAttention(entered);
    return { onFocus: enter, onKeyDown: enter, onBlur: () => setAttention((current) => (current === "none" ? "none" : "left")) };
  }

  function beginOperation(): number {
    operationRef.current += 1;
    setAttention("none");
    return operationRef.current;
  }

  function isCurrentOperation(operation: number): boolean {
    return operationRef.current === operation;
  }

  function showSignInForm(): void {
    currentUserIdRef.current = null;
    resetSharedSession();
    pendingSignedOutMessageRef.current = undefined;
    setReauthPassword("");
    setAuthState({ kind: "signed_out" });
  }

  function blockOnCleanupFailure(
    result: {
      readonly ok: boolean;
      readonly code?: string;
    },
    landing: AuthenticatedLanding,
  ): boolean {
    const presentation = deviceDraftCleanupPresentation(result);
    if (presentation === "continue") return false;
    if (presentation === "sign_in") {
      showSignInForm();
      return true;
    }
    setAuthState({ kind: "cleanup_failed", message: OFFLINE_CLEANUP_ERROR_MESSAGE, landing });
    return true;
  }

  async function captureRequestTicket(
    operation: number,
    landing: AuthenticatedLanding,
  ): Promise<OfflineDraftLifecycleTicket | null> {
    const captured = await lifecycleRef.current.captureTicket();
    if (!isCurrentOperation(operation)) return null;
    if (blockOnCleanupFailure(captured, landing) || !ticketSucceeded(captured)) return null;
    return captured.ticket;
  }

  async function activateSession(
    session: AuthenticatedSessionResponse,
    operation: number,
    ticket: OfflineDraftLifecycleTicket,
    landing: AuthenticatedLanding,
  ): Promise<void> {
    const activation = await lifecycleRef.current.activate(session.user.id, ticket);
    if (!isCurrentOperation(operation)) return;
    if (blockOnCleanupFailure(activation, landing) || !cleanupSucceeded(activation)) return;
    currentUserIdRef.current = session.user.id;
    resetSharedSession();
    if (landing === "go_home") {
      navigate(HOME_PATH, { replace: true });
      return;
    }
    setAuthState({ kind: "authenticated", session, signOut: { kind: "idle" } });
  }

  async function clearLocalDrafts(
    operation: number,
    message: string | undefined,
    explicitUserId?: string,
    ticket?: OfflineDraftLifecycleTicket,
  ): Promise<boolean> {
    pendingSignedOutMessageRef.current = message;
    const cleanup = await lifecycleRef.current.clearForLogout(
      explicitUserId ?? currentUserIdRef.current ?? undefined,
      ticket,
    );
    if (!isCurrentOperation(operation)) return false;
    if (blockOnCleanupFailure(cleanup, "show_session") || !cleanupSucceeded(cleanup)) return false;
    currentUserIdRef.current = null;
    resetSharedSession();
    setReauthPassword("");
    const signedOutMessage = pendingSignedOutMessageRef.current;
    pendingSignedOutMessageRef.current = undefined;
    setAuthState({ kind: "signed_out", ...(signedOutMessage ? { message: signedOutMessage } : {}) });
    return true;
  }

  async function restoreAuth(
    operation: number,
    signal: AbortSignal,
    landing: AuthenticatedLanding,
  ): Promise<void> {
    try {
      const ticket = await captureRequestTicket(operation, landing);
      if (ticket === null || signal.aborted) return;
      const restored = await restoreSession(apiFetch, signal);
      if (!isCurrentOperation(operation) || signal.aborted) return;
      resetSharedSession();
      switch (restored.kind) {
        case "signed_out":
          await clearLocalDrafts(operation, undefined, undefined, ticket);
          return;
        case "authenticated":
          await activateSession(restored.session, operation, ticket, landing);
          return;
        case "consent_required":
          setAuthState({ kind: "consent_required", landing });
          return;
        case "deletion_pending":
          setAuthState({ kind: "deletion_pending", landing });
          return;
        case "update_required":
          setAuthState({ kind: "update_required" });
          return;
        case "maintenance":
          setAuthState({ kind: "maintenance", landing });
          return;
        case "restoring":
        case "cleanup_failed":
        case "error":
          setAuthState({ kind: "error", message: "ログイン状態を確認できませんでした。再度お試しください。" });
      }
    } catch (error) {
      if (
        !isCurrentOperation(operation) ||
        signal.aborted ||
        (error instanceof DOMException && error.name === "AbortError")
      ) {
        return;
      }
      setAuthState({ kind: "error", message: "ログイン状態を確認できませんでした。再度お試しください。" });
    }
  }

  function retrySessionRestore(landing: AuthenticatedLanding) {
    const operation = beginOperation();
    restoreControllerRef.current?.abort();
    const controller = new AbortController();
    restoreControllerRef.current = controller;
    setAuthState({ kind: "restoring" });
    void restoreAuth(operation, controller.signal, landing);
  }

  useKeyedSubscription("restore-session", (signal) => {
    const controller = new AbortController();
    const operation = beginOperation();
    restoreControllerRef.current = controller;
    void restoreAuth(operation, controller.signal, "show_session");
    signal.addEventListener("abort", () => {
      controller.abort();
      operationRef.current += 1;
    }, { once: true });
  });

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = validateSignInInput({ email, password });
    if (!input) {
      setAttention("none");
      setAuthState({ kind: "error", message: "メールアドレスと12文字以上のパスワードを確認してください。" });
      return;
    }
    const operation = beginOperation();
    setAuthState({ kind: "submitting", step: "sending" });
    try {
      const ticket = await captureRequestTicket(operation, "go_home");
      if (ticket === null) return;
      const response = await postAuth("sign-in/email", input);
      if (isMaintenanceRejection(response)) {
        await response.body?.cancel().catch(() => undefined);
        if (isCurrentOperation(operation)) setAuthState({ kind: "maintenance", landing: "go_home" });
        return;
      }
      const body = await readBoundedJson(response, LOGIN_RESPONSE_LIMITS);
      if (!isCurrentOperation(operation)) return;
      if (response.ok && isTwoFactorRequiredResponse(body)) {
        setPassword("");
        setAuthState({ kind: "two_factor", ticket, step: "verifying" });
        return;
      }
      if (isAppUpdateRequired(response.status, body)) {
        setPassword("");
        setAuthState({ kind: "update_required" });
        return;
      }
      if (!response.ok || !isAuthenticatedSessionResponse(body)) {
        setAuthState({
          kind: "error",
          message: isPublicApiError(body)
            ? body.message
            : "ログインできませんでした。",
        });
        return;
      }
      setAuthState({ kind: "submitting", step: "accepted" });
      await completeSignIn(operation, ticket);
    } catch {
      if (!isCurrentOperation(operation)) return;
      setAuthState({ kind: "error", message: "通信できませんでした。接続を確認してください。" });
    }
  }

  async function completeSignIn(operation: number, ticket: OfflineDraftLifecycleTicket): Promise<void> {
    const restored = await restoreSession(apiFetch);
    if (!isCurrentOperation(operation)) return;
    if (restored.kind === "consent_required") {
      setPassword("");
      setAuthState({ kind: "consent_required", landing: "go_home" });
      return;
    }
    if (restored.kind === "deletion_pending") {
      setPassword("");
      setAuthState({ kind: "deletion_pending", landing: "go_home" });
      return;
    }
    if (restored.kind === "update_required") {
      setPassword("");
      setAuthState({ kind: "update_required" });
      return;
    }
    if (restored.kind === "maintenance") {
      setPassword("");
      setAuthState({ kind: "maintenance", landing: "go_home" });
      return;
    }
    if (restored.kind !== "authenticated") {
      setAuthState({ kind: "error", message: "ログイン状態を確認できませんでした。再度お試しください。" });
      return;
    }
    setPassword("");
    await activateSession(restored.session, operation, ticket, "go_home");
  }

  async function completeTwoFactor(ticket: OfflineDraftLifecycleTicket): Promise<void> {
    const operation = beginOperation();
    setAuthState({ kind: "two_factor", ticket, step: "accepted" });
    try {
      await completeSignIn(operation, ticket);
    } catch {
      if (!isCurrentOperation(operation)) return;
      setAuthState({ kind: "error", message: "通信できませんでした。接続を確認してください。" });
    }
  }

  function restartSignIn(message?: string): void {
    beginOperation();
    setAuthState(message === undefined ? { kind: "signed_out" } : { kind: "error", message });
  }

  async function signOut() {
    if (authState.kind !== "authenticated") return;
    const current = authState;
    const operation = beginOperation();
    setAuthState({ kind: "authenticated", session: current.session, signOut: { kind: "sending" } });
    try {
      const ticket = await captureRequestTicket(operation, "show_session");
      if (ticket === null) return;
      const response = await postAuth("sign-out", {});
      if (!isCurrentOperation(operation)) return;
      if (response.status === 401) {
        await clearLocalDrafts(operation, undefined, current.session.user.id, ticket);
        return;
      }
      if (!response.ok) {
        const body = await readOptionalErrorBody(response);
        if (!isCurrentOperation(operation)) return;
        setAuthState({
          ...current,
          signOut: { kind: "failed", message: isPublicApiError(body) ? body.message : "ログアウトできませんでした。" },
        });
        return;
      }
      await clearLocalDrafts(operation, "ログアウトしました。", current.session.user.id, ticket);
    } catch {
      if (!isCurrentOperation(operation)) return;
      setAuthState({ ...current, signOut: { kind: "failed", message: "通信できませんでした。接続を確認してください。" } });
    }
  }

  async function revokeAll(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (reauthPassword.length < REGISTRATION_LIMITS.passwordMinLength) return;
    if (authState.kind !== "authenticated") return;
    const current = authState;
    const operation = beginOperation();
    setAuthState({ kind: "authenticated", session: current.session, signOut: { kind: "sending" } });
    try {
      const ticket = await captureRequestTicket(operation, "show_session");
      if (ticket === null) return;
      const response = await postAuth("revoke-all", { password: reauthPassword });
      if (!isCurrentOperation(operation)) return;
      if (response.status === 401) {
        await clearLocalDrafts(operation, undefined, current.session.user.id, ticket);
        return;
      }
      if (response.status === 503) {
        setAuthState({
          ...current,
          signOut: { kind: "failed", message: "全端末からログアウトできませんでした。" },
        });
        return;
      }
      if (!response.ok) {
        const body = await readOptionalErrorBody(response);
        if (!isCurrentOperation(operation)) return;
        setAuthState({
          ...current,
          signOut: { kind: "failed", message: isPublicApiError(body) ? body.message : "全端末からログアウトできませんでした。" },
        });
        return;
      }
      await clearLocalDrafts(
        operation,
        "すべての端末からログアウトしました。",
        current.session.user.id,
        ticket,
      );
    } catch {
      if (!isCurrentOperation(operation)) return;
      setAuthState(current);
    }
  }

  if (authState.kind === "update_required") return <UpdateRequiredGate />;

  if (authState.kind === "consent_required") {
    const { landing } = authState;
    return (
      <ConsentGate
        onRecorded={() => retrySessionRestore(landing)}
        signOut={<SignOutButton onSignedOut={(message, ticket) => clearLocalDrafts(beginOperation(), message, undefined, ticket)} />}
      />
    );
  }

  if (authState.kind === "maintenance") {
    const { landing } = authState;
    return <MaintenanceScreen onRetry={() => retrySessionRestore(landing)} />;
  }

  if (authState.kind === "deletion_pending") {
    const { landing } = authState;
    return (
      <DeletionPendingGate
        onCancelled={() => retrySessionRestore(landing)}
        onSignedOut={() => retrySessionRestore("show_session")}
        signOut={<SignOutButton onSignedOut={(message, ticket) => clearLocalDrafts(beginOperation(), message, undefined, ticket)} />}
      />
    );
  }

  const submitting = authState.kind === "submitting";

  return (
    <main className="registration-shell login-shell">
      <section className="registration-intro" aria-labelledby="page-title">
        <BrandLink size="large" />
        <LoginFriends mood={friendsMood(attention, moodOutsideFields(authState))} />
        <h1 id="page-title"><PhraseText phrases={["ことばを", "育てる", "場所へ、"]} /><span><PhraseText phrases={["おかえり", "なさい。"]} /></span></h1>
        <p className="lede">確認済みのメールアドレスでログインしてください。ログイン状態はこのブラウザに安全に保持します。</p>
        <SupportNote />
      </section>

      <section className="registration-panel" aria-labelledby="login-title">
        {authState.kind === "restoring" ? (
          <div className="session-restoring" role="status" aria-live="polite">
            <h2 id="login-title">ログイン状態を確認しています…</h2>
          </div>
        ) : authState.kind === "authenticated" ? (
          <div className="session-panel">
            <p className="step-label">ログイン中</p>
            <h2 id="login-title">{authState.session.user.name}さん</h2>
            <p className="session-email">{authState.session.user.email}</p>
            {authState.signOut.kind === "failed" ? (
              <p className="form-message form-message--error" role="alert">{authState.signOut.message}</p>
            ) : null}
            <a className="primary-link session-home-link" href="/">ホームへ進む</a>
            <button className="secondary-button" type="button" onClick={signOut} disabled={authState.signOut.kind === "sending"}>この端末からログアウト</button>
            <form className="revoke-form" onSubmit={revokeAll}>
              <label htmlFor="reauth-password">現在のパスワード</label>
              <p>重要な操作のため、現在のパスワードを再入力してください。</p>
              <input
                id="reauth-password"
                type="password"
                autoComplete="current-password"
                minLength={REGISTRATION_LIMITS.passwordMinLength}
                maxLength={REGISTRATION_LIMITS.passwordMaxLength}
                value={reauthPassword}
                onChange={(event) => setReauthPassword(event.target.value)}
                {...watch("password")}
                disabled={authState.signOut.kind === "sending"}
                required
              />
              <button className="secondary-button" type="submit" disabled={authState.signOut.kind === "sending" || reauthPassword.length < REGISTRATION_LIMITS.passwordMinLength}>すべての端末からログアウト</button>
            </form>
          </div>
        ) : authState.kind === "two_factor" ? (
          <TwoFactorSignInStep
            onVerified={() => completeTwoFactor(authState.ticket)}
            onRestart={restartSignIn}
          />
        ) : authState.kind === "cleanup_failed" ? (
          <div className="session-restoring">
            <h2 id="login-title">端末の下書きを確認できません</h2>
            <p className="form-message form-message--error" role="alert">{authState.message}</p>
            <button type="button" onClick={() => retrySessionRestore(authState.landing)}>もう一度確認する</button>
            <a className="text-link" href="/login">ログイン画面を開く</a>
          </div>
        ) : (
          <>
            <div className="panel-heading">
              <h2 id="login-title">ログイン</h2>
              <p>メール確認が完了したアカウントを利用できます。</p>
            </div>
            <form onSubmit={signIn} noValidate>
              <label htmlFor="email">メールアドレス</label>
              <input id="email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} {...watch("email")} disabled={submitting} required />
              <label htmlFor="password">パスワード</label>
              <input id="password" type="password" autoComplete="current-password" minLength={REGISTRATION_LIMITS.passwordMinLength} maxLength={REGISTRATION_LIMITS.passwordMaxLength} value={password} onChange={(event) => setPassword(event.target.value)} {...watch("password")} disabled={submitting} required />
              {authState.kind === "error" ? <p className="form-message form-message--error" role="alert">{authState.message}</p> : null}
              {authState.kind === "signed_out" && authState.message ? <p className="form-message form-message--accepted" role="status">{authState.message}</p> : null}
              <button className="login-submit" type="submit" disabled={submitting}>{submitting ? "ログインしています…" : "ログイン"}</button>
            </form>
            <p className="availability-note">アカウントをお持ちでない場合は <a href="/register">新規登録</a> へ進んでください。</p>
          </>
        )}
      </section>
    </main>
  );
}
