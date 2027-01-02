import { useState, type MouseEvent, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Link, useLocation, useNavigationType, type LinkProps } from "react-router";

import {
  GARDEN_NOTICE_COPY,
  SESSION_EXPIRED_MESSAGE,
  type SessionActivityResult,
  type SessionState,
} from "./app-shell-model";
import {
  NAV_PILL_REST,
  navItems,
  navOriginState,
  navPillOffset,
  navPillStart,
  readNavOrigin,
  type NavItem,
} from "./app-navigation";
import { useHistoryPath } from "./ai-results/history-garden";
import { DeletionPendingGate } from "./account-deletion/components";
import { UpdateRequiredGate } from "./app-update/update-required-gate";
import { ConsentGate } from "./consent/components";
import { MaintenanceScreen } from "./maintenance/maintenance-screen";
import { shellGardenNotice, type GardenState } from "./garden-model";
import { showsManagementNavigation } from "./management-navigation";
import {
  getSharedOfflineDraftLifecycle,
  type MarkSignedOut,
} from "./offline-lifecycle";
import { EASE_OUT, MOTION_BASE_SECONDS } from "./motion-tokens";
import { NavIcon } from "./nav-icon";
import { PhraseText } from "./phrase-text";
import { userInitial } from "./user-initial";
import { postAuth } from "./platform/api-client.js";
import { BrandLink } from "./brand-mark";

type SessionControls = {
  state: SessionState;
  refresh: () => void;
  markSignedOut: MarkSignedOut;
};

export type SignedOutSession = Extract<SessionState, { kind: "signed_out" }>;

export type SignedOutOnlyControls = Omit<SessionControls, "state"> & {
  state: Exclude<SessionState, { kind: "authenticated" }>;
};

export function signedOutOnly(
  { state, ...controls }: SignedOutOnlyControls,
  renderSignedOut: (state: SignedOutSession) => ReactNode,
): ReactNode {
  return state.kind === "signed_out" ? renderSignedOut(state) : <SessionEntry {...controls} state={state} />;
}

export function SessionEntry({ state, refresh, markSignedOut }: SessionControls) {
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
          <BrandLink size="compact" />
          <h1 id="session-title"><PhraseText phrases={["ログイン状態を", "確認できません"]} /></h1>
          <p className="form-message form-message--error" role="alert">{state.message}</p>
          <button type="button" onClick={refresh}>もう一度確認する</button>
          <a className="text-link" href="/login">ログイン画面を開く</a>
        </section>
      </main>
    );
  }

  if (state.kind === "maintenance") {
    return <MaintenanceScreen onRetry={refresh} />;
  }

  if (state.kind === "cleanup_failed") {
    return (
      <main className="session-entry" aria-labelledby="session-title">
        <section className="session-entry__card">
          <BrandLink size="compact" />
          <h1 id="session-title"><PhraseText phrases={["端末の", "下書きを", "確認できません"]} /></h1>
          <p className="form-message form-message--error" role="alert">{state.message}</p>
          <button type="button" onClick={refresh}>もう一度確認する</button>
          <a className="text-link" href="/login">ログイン画面を開く</a>
        </section>
      </main>
    );
  }

  if (state.kind === "update_required") return <UpdateRequiredGate />;

  const signOut = <SignOutButton onSignedOut={markSignedOut} />;

  if (state.kind === "consent_required") {
    return (
      <ConsentGate
        onRecorded={refresh}
        signOut={signOut}
      />
    );
  }

  if (state.kind === "deletion_pending") {
    return (
      <DeletionPendingGate
        onCancelled={refresh}
        onSignedOut={refresh}
        signOut={signOut}
      />
    );
  }

  if (state.kind === "signed_out") {
    return (
      <main className="session-entry" aria-labelledby="session-title">
        <section className="session-entry__card">
          <BrandLink size="compact" />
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

type SessionActivityLinkProps = Omit<LinkProps, "onClick"> & {
  onUserAction?: (() => Promise<SessionActivityResult>) | undefined;
};

function SessionActivityLink({
  onUserAction,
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

  return <Link onClick={handleClick} {...props} />;
}

const PILL_TRANSITION = { duration: MOTION_BASE_SECONDS, ease: EASE_OUT };

function NavPill({ from }: { readonly from: number }) {
  const reduceMotion = useReducedMotion() ?? false;
  return (
    <motion.span
      className="nav-pill"
      aria-hidden="true"
      data-still-on-load="nav-pill"
      data-nav-pill-from={from === 0 ? undefined : from}
      initial={navPillStart(from, reduceMotion)}
      animate={NAV_PILL_REST}
      transition={PILL_TRANSITION}
    />
  );
}

function NavigationLinks({
  items,
  active,
  pillOffset,
  labelClassName,
  onUserAction,
}: {
  items: readonly NavItem[];
  active: AppFrameProps["active"];
  pillOffset: number;
  labelClassName?: string;
  onUserAction?: (() => Promise<SessionActivityResult>) | undefined;
}) {
  const currentItem = items.find((item) => item.id === active);
  const origin = currentItem ? navOriginState(currentItem.id) : undefined;
  return items.map((item) => {
    const current = item.id === active;
    return (
      <SessionActivityLink
        key={item.id}
        to={item.to}
        state={origin}
        aria-current={current ? "page" : undefined}
        onUserAction={onUserAction}
      >
        <NavIcon name={item.id} />
        <span className={labelClassName}>{item.label}</span>
        {current ? <NavPill from={pillOffset} /> : null}
      </SessionActivityLink>
    );
  });
}

export function AppFrame({
  active,
  user,
  children,
  gardenState,
  onUserAction,
}: AppFrameProps) {
  const gardenNotice = shellGardenNotice(gardenState);
  const gardenNoticeCopy = gardenNotice === null ? null : GARDEN_NOTICE_COPY[gardenNotice];
  const historyPath = useHistoryPath(gardenState);
  const items = navItems(showsManagementNavigation(user.id, gardenState))
    .map((item) => item.id === "runs" ? { ...item, to: historyPath } : item);
  const navigationBusy = gardenState.kind === "loading";
  const origin = readNavOrigin(useLocation().state);
  const navigationType = useNavigationType();
  const pillOffset = navPillOffset({ items, active, origin, navigationType });
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">本文へ移動</a>
      <aside className="app-masthead">
        <SessionActivityLink className="app-brand touch-target" to="/" aria-label="minori ホーム" onUserAction={onUserAction}>minori</SessionActivityLink>
        {gardenNoticeCopy === null ? null : (
          <div className="garden-status">
            <span className="garden-status__mark" aria-hidden="true" />
            <div>
              <strong>{gardenNoticeCopy.label}</strong>
              <span>{gardenNoticeCopy.description}</span>
            </div>
          </div>
        )}
        <nav className="app-navigation app-nav" aria-label="メインナビゲーション" aria-busy={navigationBusy}>
          <NavigationLinks items={items} active={active} pillOffset={pillOffset} onUserAction={onUserAction} />
        </nav>
        <div className="app-user">
          <span className="app-user__avatar" aria-hidden="true">{userInitial(user.name)}</span>
          <div><strong>{user.name}</strong><span>{user.email}</span></div>
        </div>
      </aside>
      <div className="app-workspace">
        <header className="app-topbar">
          <SessionActivityLink className="app-brand app-brand--mobile touch-target" to="/" onUserAction={onUserAction}>minori</SessionActivityLink>
          <p>{SHELL_TITLE[active]}</p>
          <SessionActivityLink className="topbar-settings" to="/settings" aria-label="設定を開く" onUserAction={onUserAction}><NavIcon name="settings" /></SessionActivityLink>
        </header>
        <main id="main-content" className="app-main">{children}</main>
        <nav className="bottom-navigation app-nav" aria-label="モバイルナビゲーション" aria-busy={navigationBusy}>
          <NavigationLinks items={items} active={active} pillOffset={pillOffset} labelClassName="bottom-navigation__label" onUserAction={onUserAction} />
        </nav>
      </div>
    </div>
  );
}

export function SignOutButton({
  onSignedOut,
}: {
  onSignedOut: MarkSignedOut;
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
      const response = await postAuth("sign-out", {});
      if (!response.ok) {
        if (response.status === 401) {
          const cleared = await onSignedOut(SESSION_EXPIRED_MESSAGE, ticketResult.ticket);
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
