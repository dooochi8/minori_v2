import { REGISTRATION_LIMITS, TWO_FACTOR_INPUT_LENGTHS } from "@minori/contracts";
import { useRef, useState, type FormEvent } from "react";

import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import {
  SIGN_IN_NETWORK_ERROR,
  TWO_FACTOR_FAILURE_MESSAGES,
  codeError,
  confirmTwoFactorEnrollment,
  disableTwoFactor,
  fetchTwoFactorStatus,
  startTwoFactorEnrollment,
  verifySignInCode,
  type CodeError,
  type CodeShake,
  type SignInCodeKind,
  type TwoFactorFailure,
} from "./model";
import "./styles.css";

type LoadState = Readonly<{ kind: "loading" | "unavailable" }> | Readonly<{ kind: "ready"; enabled: boolean }>;

type Step =
  | Readonly<{ kind: "idle"; notice: string | null; error: string | null }>
  | Readonly<{ kind: "starting" | "disabling" }>
  | Readonly<{
      kind: "enrolling" | "confirming";
      totpUri: string;
      setupKey: string;
      recoveryCodes: readonly string[];
      error: CodeError | null;
    }>;

const ENDS_ENROLLMENT = {
  signed_out: true,
  reauthentication_failed: false,
  already_enabled: false,
  not_enabled: false,
  setup_required: true,
  code_rejected: false,
  recovery_rejected: false,
  challenge_expired: false,
  code_reused: false,
  account_unavailable: false,
  already_signed_in: false,
  locked: false,
  rate_limited: false,
  invalid_code: false,
  unavailable: false,
} as const satisfies Record<TwoFactorFailure, boolean>;

const IDLE: Step = { kind: "idle", notice: null, error: null };

function PasswordField({ id, value, disabled, onChange }: {
  id: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <>
      <label htmlFor={id}>現在のパスワード</label>
      <input
        id={id}
        type="password"
        autoComplete="current-password"
        minLength={REGISTRATION_LIMITS.passwordMinLength}
        maxLength={REGISTRATION_LIMITS.passwordMaxLength}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        required
      />
    </>
  );
}

function CodeField({ id, kind, value, disabled, shake, onChange }: {
  id: string;
  kind: SignInCodeKind;
  value: string;
  disabled: boolean;
  shake: CodeShake | null | undefined;
  onChange: (value: string) => void;
}) {
  const rejectedMark = shake ?? undefined;
  return kind === "totp" ? (
    <>
      <label htmlFor={id}>認証アプリの6桁のコード</label>
      <input
        id={id}
        className="two-factor-code"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        data-rejected={rejectedMark}
        maxLength={TWO_FACTOR_INPUT_LENGTHS.totpCode}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        required
      />
    </>
  ) : (
    <>
      <label htmlFor={id}>回復コード（例: abcde-12345）</label>
      <input
        id={id}
        className="two-factor-code"
        type="text"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        data-rejected={rejectedMark}
        maxLength={TWO_FACTOR_INPUT_LENGTHS.recoveryCode}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        required
      />
    </>
  );
}

export function TwoFactorSettingsCard({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [load, setLoad] = useState<LoadState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [step, setStep] = useState<Step>(IDLE);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const codeAttempts = useRef(0);

  useKeyedSubscription(JSON.stringify(["two-factor-status", attempt]), (signal) => {
    fetchTwoFactorStatus(signal).then((result) => {
      if (signal.aborted) return;
      if (result.kind === "signed_out") {
        onUnauthorized();
        return;
      }
      setLoad(result.kind === "ready" ? { kind: "ready", enabled: result.enabled } : { kind: "unavailable" });
    }).catch(() => {
      if (!signal.aborted) setLoad({ kind: "unavailable" });
    });
  });

  function reload(notice: string | null) {
    setLoad({ kind: "loading" });
    setPassword("");
    setCode("");
    setStep({ kind: "idle", notice, error: null });
    setAttempt((value) => value + 1);
  }

  function failIdle(failure: TwoFactorFailure) {
    switch (failure) {
      case "signed_out":
        onUnauthorized();
        return;
      case "already_enabled":
      case "not_enabled":
        reload(TWO_FACTOR_FAILURE_MESSAGES[failure]);
        return;
      case "reauthentication_failed":
      case "setup_required":
      case "code_rejected":
      case "recovery_rejected":
      case "challenge_expired":
      case "code_reused":
      case "account_unavailable":
      case "already_signed_in":
      case "locked":
      case "rate_limited":
      case "invalid_code":
      case "unavailable":
        setStep({ kind: "idle", notice: null, error: TWO_FACTOR_FAILURE_MESSAGES[failure] });
    }
  }

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStep({ kind: "starting" });
    try {
      const result = await startTwoFactorEnrollment(password);
      if (result.kind !== "rate_limited") setPassword("");
      if (result.kind === "enrollment") {
        setCode("");
        setStep({ kind: "enrolling", totpUri: result.totpUri, setupKey: result.setupKey, recoveryCodes: result.recoveryCodes, error: null });
      } else {
        failIdle(result.kind);
      }
    } catch {
      failIdle("unavailable");
    }
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step.kind !== "enrolling") return;
    const enrolling = step;
    setStep({ ...enrolling, kind: "confirming", error: null });
    try {
      const result = await confirmTwoFactorEnrollment(code);
      if (result.kind === "enabled") {
        reload("2段階認証を有効にしました。ほかの端末はログアウトしました。次回のログインから、パスワードのあとにコードを入力します。");
      } else if (ENDS_ENROLLMENT[result.kind]) {
        failIdle(result.kind);
      } else {
        codeAttempts.current += 1;
        setStep({ ...enrolling, error: codeError(result.kind, codeAttempts.current) });
      }
    } catch {
      setStep({ ...enrolling, error: codeError("unavailable", codeAttempts.current) });
    }
  }

  async function disable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStep({ kind: "disabling" });
    try {
      const result = await disableTwoFactor(password);
      if (result.kind !== "rate_limited") setPassword("");
      if (result.kind === "disabled") reload("2段階認証を無効にしました。ほかの端末はログアウトしました。");
      else failIdle(result.kind);
    } catch {
      failIdle("unavailable");
    }
  }

  const busy = step.kind === "starting" || step.kind === "disabling" || step.kind === "confirming";
  const passwordReady = password.length >= REGISTRATION_LIMITS.passwordMinLength;

  return (
    <section className="settings-card" aria-labelledby="two-factor-settings-title">
      <div>
        <h2 id="two-factor-settings-title">2段階認証</h2>
        <p>ログインのとき、パスワードに加えて認証アプリの6桁のコードを確かめます。いまは任意です。運営が代わりに解除することはできないため、回復コードは必ず保管してください。回復コードを使い切ったら、いったん無効にしてから設定し直してください。</p>
        {load.kind === "loading" ? <p className="settings-note" role="status">設定を確認しています…</p> : null}
        {load.kind === "unavailable" ? (
          <div className="two-factor-panel">
            <p className="form-message form-message--error" role="alert">2段階認証の設定を表示できません。</p>
            <button className="secondary-button" type="button" onClick={() => reload(null)}>もう一度取得する</button>
          </div>
        ) : null}
        {load.kind === "ready" && (step.kind === "enrolling" || step.kind === "confirming") ? (
          <div className="two-factor-panel">
            <ol className="two-factor-steps">
              <li>
                <p>認証アプリ（Google Authenticator、Microsoft Authenticator、iPhone のパスワードなど）にアカウントを追加し、次の設定キーを入力します。</p>
                <p className="two-factor-key" aria-label="設定キー"><code>{step.setupKey}</code></p>
                <a className="secondary-button two-factor-link" href={step.totpUri}>この端末の認証アプリで開く</a>
              </li>
              <li>
                <p><strong>回復コードを保管してください。</strong>認証アプリを使えなくなったときに、1つにつき1回だけ使えます。この画面を閉じると二度と表示しません。</p>
                <ul className="two-factor-recovery" aria-label="回復コード">
                  {step.recoveryCodes.map((recoveryCode) => <li key={recoveryCode}><code>{recoveryCode}</code></li>)}
                </ul>
              </li>
              <li>
                <form className="two-factor-form" onSubmit={confirm} noValidate>
                  <CodeField id="two-factor-confirm-code" kind="totp" value={code} disabled={busy} shake={step.error?.shake} onChange={setCode} />
                  {step.error !== null ? <p className="form-message form-message--error" role="alert">{step.error.message}</p> : null}
                  <div className="two-factor-actions">
                    <button type="submit" disabled={busy}>{step.kind === "confirming" ? "確認しています…" : "コードを確認して有効にする"}</button>
                    <button className="secondary-button" type="button" disabled={busy} onClick={() => reload(null)}>やめる</button>
                  </div>
                </form>
              </li>
            </ol>
          </div>
        ) : null}
        {load.kind === "ready" && step.kind !== "enrolling" && step.kind !== "confirming" ? (
          <div className="two-factor-panel">
            <dl className="profile-list">
              <div><dt>状態</dt><dd>{load.enabled ? "有効" : "無効"}</dd></div>
            </dl>
            <form className="two-factor-form" onSubmit={load.enabled ? disable : start}>
              <p>{load.enabled ? "無効にするには、現在のパスワードを入力してください。ほかの端末はログアウトします。" : "重要な操作のため、現在のパスワードを入力してください。"}</p>
              <PasswordField id="two-factor-password" value={password} disabled={busy} onChange={setPassword} />
              <button className="secondary-button" type="submit" disabled={busy || !passwordReady}>
                {load.enabled
                  ? step.kind === "disabling" ? "無効にしています…" : "2段階認証を無効にする"
                  : step.kind === "starting" ? "準備しています…" : "2段階認証を設定する"}
              </button>
            </form>
          </div>
        ) : null}
        {step.kind === "idle" && step.notice !== null ? <p className="settings-note" role="status">{step.notice}</p> : null}
        {step.kind === "idle" && step.error !== null ? <p className="form-message form-message--error" role="alert">{step.error}</p> : null}
      </div>
    </section>
  );
}

export function TwoFactorSignInStep({ onVerified, onRestart }: {
  onVerified: () => Promise<void>;
  onRestart: (message?: string) => void;
}) {
  const [kind, setKind] = useState<SignInCodeKind>("totp");
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<CodeError | null>(null);
  const codeAttempts = useRef(0);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const result = await verifySignInCode(kind, code);
      switch (result.kind) {
        case "authenticated":
        case "already_signed_in":
          await onVerified();
          return;
        case "challenge_expired":
        case "code_reused":
        case "account_unavailable":
        case "locked":
          onRestart(TWO_FACTOR_FAILURE_MESSAGES[result.kind]);
          return;
        case "signed_out":
        case "reauthentication_failed":
        case "already_enabled":
        case "not_enabled":
        case "setup_required":
        case "code_rejected":
        case "recovery_rejected":
        case "rate_limited":
        case "invalid_code":
        case "unavailable":
          codeAttempts.current += 1;
          setError(codeError(result.kind, codeAttempts.current));
      }
    } catch {
      setError(SIGN_IN_NETWORK_ERROR);
    } finally {
      setSubmitting(false);
    }
  }

  function switchKind(next: SignInCodeKind) {
    setKind(next);
    setCode("");
    setError(null);
  }

  return (
    <>
      <div className="panel-heading">
        <h2 id="login-title">2段階認証</h2>
        <p>{kind === "totp" ? "認証アプリに表示されている6桁のコードを入力してください。" : "保管している回復コードを1つ入力してください。使った回復コードは無効になります。"}</p>
      </div>
      <form onSubmit={submit} noValidate>
        <CodeField id="two-factor-sign-in-code" kind={kind} value={code} disabled={submitting} shake={error?.shake} onChange={setCode} />
        {error !== null ? <p className="form-message form-message--error" role="alert">{error.message}</p> : null}
        <button type="submit" disabled={submitting}>{submitting ? "確認しています…" : "確認してログイン"}</button>
      </form>
      <div className="two-factor-alternatives">
        <button className="secondary-button" type="button" disabled={submitting} onClick={() => switchKind(kind === "totp" ? "recovery" : "totp")}>
          {kind === "totp" ? "認証アプリを使えないときは回復コードを使う" : "認証アプリのコードを使う"}
        </button>
        <button className="secondary-button" type="button" disabled={submitting} onClick={() => onRestart()}>メールアドレスの入力に戻る</button>
      </div>
    </>
  );
}
