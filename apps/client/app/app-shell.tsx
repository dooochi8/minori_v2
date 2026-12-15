import { useState, type MouseEvent, type ReactNode } from "react";
import { Link } from "react-router";

import {
  GARDEN_STATUS_COPY,
  type SessionActivityResult,
  type SessionState,
} from "./app-shell-model";
import { ConsentGate } from "./consent/components";
import { shellGardenStatus, type GardenState } from "./garden-model";
import { showsManagementNavigation } from "./management-navigation";
import {
  getSharedOfflineDraftLifecycle,
  type OfflineDraftLifecycleTicket,
} from "./offline-lifecycle";
import { PhraseText } from "./phrase-text";

type SessionControls = {
  state: SessionState;
  refresh: () => void;
};

export type SignedOutSession = Extract<SessionState, { kind: "signed_out" }>;

export type SignedOutOnlyControls = {
  state: Exclude<SessionState, { kind: "authenticated" }>;
  refresh: () => void;
};

export function signedOutOnly(
  { state, refresh }: SignedOutOnlyControls,
  renderSignedOut: (state: SignedOutSession) => ReactNode,
): ReactNode {
  return state.kind === "signed_out" ? renderSignedOut(state) : <SessionEntry state={state} refresh={refresh} />;
}

export function SessionEntry({ state, refresh }: SessionControls) {
  if (state.kind === "restoring") {
    return (
      <main className="session-entry" aria-labelledby="session-title">
        <section className="session-entry__card" role="status" aria-live="polite">
          <span className="session-spinner" aria-hidden="true" />
          <h1 id="session-title"><PhraseText phrases={["ログイン状態を", "確認しています"]} /></h1>
          <p>しばらくお待ちください。</p>
        </section>
      </main>
    );
  }

  if (state.kind === "error") {
    return (
      <main className="session-entry" aria-labelledby="session-title">
        <section className="session-entry__card">
          <a className="brand brand--compact touch-target" href="/">minori</a>
          <h1 id="session-title"><PhraseText phrases={["ログイン状態を", "確認できません"]} /></h1>
          <p className="form-message form-message--error" role="alert">{state.message}</p>
          <button type="button" onClick={refresh}>もう一度確認する</button>
          <a className="text-link" href="/login">ログイン画面を開く</a>
        </section>
      </main>
    );
  }

  if (state.kind === "cleanup_failed") {
    return (
      <main className="session-entry" aria-labelledby="session-title">
        <section className="session-entry__card">
          <a className="brand brand--compact touch-target" href="/">minori</a>
          <h1 id="session-title"><PhraseText phrases={["端末の", "下書きを", "確認できません"]} /></h1>
          <p className="form-message form-message--error" role="alert">{state.message}</p>
          <button type="button" onClick={refresh}>もう一度確認する</button>
          <a className="text-link" href="/login">ログイン画面を開く</a>
        </section>
      </main>
    );
  }

  if (state.kind === "consent_required") {
    return (
      <ConsentGate
        onRecorded={refresh}
        signOut={<SignOutButton onSignedOut={() => { refresh(); return true; }} />}
      />
    );
  }

  if (state.kind === "signed_out") {
    return (
      <main className="session-entry" aria-labelledby="session-title">
        <section className="session-entry__card">
          <a className="brand brand--compact touch-target" href="/">minori</a>
          <h1 id="session-title"><PhraseText phrases={["毎日の", "ことばを、", "安心して", "育てる。"]} /></h1>
          <p>ホームを利用するには、確認済みのメールアドレスでログインしてください。</p>
          {state.message ? <p className="form-message form-message--accepted" role="status">{state.message}</p> : null}
          <div className="session-entry__actions">
            <a className="primary-link" href="/login">ログイン</a>
            <a className="secondary-link" href="/register">アカウントを作成</a>
          </div>
        </section>
      </main>
    );
  }

  return null;
}

type AppFrameProps = {
  active: "home" | "members" | "runs" | "shared" | "settings" | "invitation" | "garden-application";
  user: { id: string; name: string; email: string };
  children: ReactNode;
  gardenState: GardenState;
  onUserAction?: () => Promise<SessionActivityResult>;
};

const SHELL_TITLE = {
  home: "ホーム",
  members: "園の管理",
  runs: "AI結果",
  shared: "園の共有",
  settings: "設定",
  invitation: "招待",
  "garden-application": "園の新設申請",
} as const;

type SessionActivityLinkProps = {
  to: string;
  onUserAction?: (() => Promise<SessionActivityResult>) | undefined;
  children: ReactNode;
  className?: string;
  "aria-label"?: string;
  "aria-current"?: "page" | undefined;
};

function SessionActivityLink({
  to,
  onUserAction,
  children,
  ...props
}: SessionActivityLinkProps) {
  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    if (
      onUserAction &&
      event.button === 0 &&
      !event.metaKey &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.shiftKey
    ) {
      void onUserAction();
    }
  }

  return <Link to={to} onClick={handleClick} {...props}>{children}</Link>;
}

export function AppFrame({
  active,
  user,
  children,
  gardenState,
  onUserAction,
}: AppFrameProps) {
  const gardenStatus = shellGardenStatus(gardenState);
  const garden = GARDEN_STATUS_COPY[gardenStatus];
  const canManageGarden = showsManagementNavigation(user.id, gardenState);
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">本文へ移動</a>
      <aside className="app-sidebar">
        <SessionActivityLink className="app-brand touch-target" to="/" aria-label="minori ホーム" onUserAction={onUserAction}>minori</SessionActivityLink>
        <div className={`garden-status garden-status--${gardenStatus}`}>
          <span className="garden-status__mark" aria-hidden="true" />
          <div>
            <strong>{garden.label}</strong>
            <span>{garden.description}</span>
          </div>
        </div>
        <nav className="app-navigation" aria-label="メインナビゲーション">
          <SessionActivityLink to="/" aria-current={active === "home" ? "page" : undefined} onUserAction={onUserAction}>
            <span aria-hidden="true">⌂</span>ホーム
          </SessionActivityLink>
          {canManageGarden ? (
            <SessionActivityLink to="/members" aria-current={active === "members" ? "page" : undefined} onUserAction={onUserAction}>
              <span aria-hidden="true">♧</span>園の管理
            </SessionActivityLink>
          ) : null}
          <SessionActivityLink to="/runs" aria-current={active === "runs" ? "page" : undefined} onUserAction={onUserAction}>
            <span aria-hidden="true">▤</span>AI結果
          </SessionActivityLink>
          <SessionActivityLink to="/shared" aria-current={active === "shared" ? "page" : undefined} onUserAction={onUserAction}>
            <span aria-hidden="true">✦</span>園の共有
          </SessionActivityLink>
          <SessionActivityLink to="/settings" aria-current={active === "settings" ? "page" : undefined} onUserAction={onUserAction}>
            <span aria-hidden="true">⚙</span>設定
          </SessionActivityLink>
        </nav>
        <div className="app-user">
          <span className="app-user__avatar" aria-hidden="true">{user.name.slice(0, 1) || "M"}</span>
          <div><strong>{user.name}</strong><span>{user.email}</span></div>
        </div>
      </aside>
      <div className="app-workspace">
        <header className="app-topbar">
          <SessionActivityLink className="app-brand app-brand--mobile touch-target" to="/" onUserAction={onUserAction}>minori</SessionActivityLink>
          <p>{SHELL_TITLE[active]}</p>
          <SessionActivityLink className="topbar-settings" to="/settings" aria-label="設定を開く" onUserAction={onUserAction}>⚙</SessionActivityLink>
        </header>
        <main id="main-content" className="app-main">{children}</main>
        <nav className="bottom-navigation" aria-label="モバイルナビゲーション">
          <SessionActivityLink to="/" aria-current={active === "home" ? "page" : undefined} onUserAction={onUserAction}><span aria-hidden="true">⌂</span><span className="bottom-navigation__label">ホーム</span></SessionActivityLink>
          {canManageGarden ? (
            <SessionActivityLink to="/members" aria-current={active === "members" ? "page" : undefined} onUserAction={onUserAction}><span aria-hidden="true">♧</span><span className="bottom-navigation__label">園の管理</span></SessionActivityLink>
          ) : null}
          <SessionActivityLink to="/runs" aria-current={active === "runs" ? "page" : undefined} onUserAction={onUserAction}><span aria-hidden="true">▤</span><span className="bottom-navigation__label">AI結果</span></SessionActivityLink>
          <SessionActivityLink to="/shared" aria-current={active === "shared" ? "page" : undefined} onUserAction={onUserAction}><span aria-hidden="true">✦</span><span className="bottom-navigation__label">園の共有</span></SessionActivityLink>
          <SessionActivityLink to="/settings" aria-current={active === "settings" ? "page" : undefined} onUserAction={onUserAction}><span aria-hidden="true">⚙</span><span className="bottom-navigation__label">設定</span></SessionActivityLink>
        </nav>
      </div>
    </div>
  );
}

export function SignOutButton({
  onSignedOut,
}: {
  onSignedOut: (
    message: string,
    ticket?: OfflineDraftLifecycleTicket,
  ) => Promise<boolean> | boolean;
}) {
  const [state, setState] = useState<"idle" | "busy" | "error">("idle");

  async function signOut() {
    if (state === "busy") return;
    setState("busy");
    try {
      const ticketResult = await getSharedOfflineDraftLifecycle().captureTicket();
      if (!ticketResult.ok) {
        setState("error");
        return;
      }
      const response = await fetch("/api/auth/sign-out", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      if (!response.ok) {
        if (response.status === 401) {
          const cleared = await onSignedOut(
            "ログインの有効期限が切れました。ログインし直してください。",
            ticketResult.ticket,
          );
          if (!cleared) setState("error");
          return;
        }
        setState("error");
        return;
      }
      const cleared = await onSignedOut("ログアウトしました。", ticketResult.ticket);
      if (!cleared) setState("error");
    } catch {
      setState("error");
    }
  }

  return (
    <div className="sign-out-panel">
      {state === "error" ? (
        <p className="form-message form-message--error" role="alert">ログアウトできませんでした。接続を確認して再度お試しください。</p>
      ) : null}
      <button className="danger-button" type="button" onClick={signOut} disabled={state === "busy"}>
        {state === "busy" ? "ログアウトしています…" : "この端末からログアウト"}
      </button>
    </div>
  );
}
