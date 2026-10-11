import "../invitations/styles.css";

import { useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import type { GardenState } from "../garden-model";
import { useInvitationAcceptance } from "../invitations/hooks";
import {
  invitationNavigationStamp,
  readInvitationTokenFromFragment,
  shouldReadInvitationFragment,
} from "../invitations/token";

export { readInvitationTokenFromFragment } from "../invitations/token";

export function meta() {
  return [
    { title: "園への招待 | minori" },
    { name: "description", content: "minoriの園への招待を確認" },
  ];
}

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u;
function validIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128 && value.trim() === value && IDENTIFIER_PATTERN.test(value);
}

function shellGardenStatus(state: GardenState): "unconnected" | "empty" | "failed" | "ready" {
  if (state.kind === "loading" || state.kind === "unconnected") return "unconnected";
  if (state.kind === "empty") return "empty";
  if (state.kind === "failed") return "failed";
  return "ready";
}

function InvitationCard({
  invitationId,
  token,
  userId,
  onUnauthorized,
}: {
  invitationId: string;
  token: string;
  userId: string;
  onUnauthorized: () => void;
}) {
  const acceptance = useInvitationAcceptance(invitationId, token, userId, onUnauthorized);
  const state = acceptance.state;
  return (
    <section className="invitation-card" aria-labelledby="invitation-title">
      <div className="invitation-card__heading">
        <div>
          <p className="step-label">INVITATION</p>
          <h1 id="invitation-title">園への招待を確認</h1>
        </div>
      </div>
      {state.kind === "accepted" ? (
        <>
          <p className="form-message form-message--accepted" role="status">招待を受け入れました。園の所属を更新しています。</p>
          <p><Link className="text-link" to="/">ホームを開く</Link></p>
        </>
      ) : null}
      {state.kind === "idle" ? (
        <>
          <p>確認済みのアカウントでこの招待を受け入れます。Tokenは画面や保存領域に表示しません。</p>
          <button type="button" onClick={() => void acceptance.accept()}>招待を受け入れる</button>
        </>
      ) : null}
      {state.kind === "submitting" ? <p role="status" aria-live="polite">招待を確認しています…</p> : null}
      {state.kind === "unauthorized" ? <p className="form-message form-message--error" role="alert">Sessionの有効期限が切れました。ログインし直してください。</p> : null}
      {state.kind === "forbidden" || state.kind === "expired" || state.kind === "wrong_email" || state.kind === "invalid_or_wrong_account" || state.kind === "already_member" || state.kind === "revoked" || state.kind === "failed" ? <p className="form-message form-message--error" role="alert">{state.message}</p> : null}
      {state.kind !== "accepted" && state.kind !== "idle" && state.kind !== "submitting" ? <button type="button" onClick={() => void acceptance.accept()}>もう一度確認する</button> : null}
    </section>
  );
}

function SignedOutInvitation({ hasToken }: { hasToken: boolean }) {
  return (
    <main className="session-entry" aria-labelledby="invitation-title">
      <section className="session-entry__card">
        <a className="brand brand--compact" href="/">minori</a>
        <p className="eyebrow">INVITATION</p>
        <h1 id="invitation-title">園への招待があります</h1>
        {hasToken ? (
          <>
            <p>ログイン後に招待を受け入れます。URLのTokenはログイン・登録へ引き渡さず、保存もしません。</p>
            <ol>
              <li>招待先のメールアドレスでログインまたは登録し、メール確認を完了する</li>
              <li>ログイン後、元の最新招待メールをもう一度開く（この画面からの自動復帰は行いません）</li>
              <li>招待画面で「招待を受け入れる」を明示的に押す</li>
            </ol>
          </>
        ) : <p className="form-message form-message--error" role="alert">招待Tokenを確認できません。最新の招待メールのリンクを開き直してください。</p>}
        <div className="session-entry__actions">
          <a className="primary-link" href="/login">ログイン</a>
          <a className="secondary-link" href="/register">アカウントを作成</a>
        </div>
      </section>
    </main>
  );
}

export default function Invitation() {
  const params = useParams();
  const location = useLocation();
  const invitationId = validIdentifier(params.invitationId) ? params.invitationId : "";
  const [fragment, setFragment] = useState<{ token: string | null; revision: number; pathname: string } | null>(null);
  const capturedNavigation = useRef<string | null>(null);
  const revision = useRef(0);
  const fragmentRead = fragment !== null && fragment.pathname === location.pathname;
  const token = fragmentRead ? fragment.token : null;
  const session = useSession();
  const user = session.state.kind === "authenticated" ? session.state.session.user : null;
  const authenticated = user !== null;
  const gardens = useGardens({
    enabled: authenticated,
    identityKey: user?.id ?? "",
    onUnauthorized: session.refresh,
  });

  useLayoutEffect(() => {
    function capture(force = false) {
      if (window.location.pathname !== location.pathname) return;
      const stamp = invitationNavigationStamp(
        window.location.pathname,
        window.location.search,
        window.history.state?.key,
      );
      if (!shouldReadInvitationFragment(force, capturedNavigation.current, stamp, window.location.hash)) return;
      capturedNavigation.current = stamp;
      revision.current += 1;
      setFragment({
        token: readInvitationTokenFromFragment(window.location.hash),
        revision: revision.current,
        pathname: window.location.pathname,
      });
      // Keep Router's history metadata. The token lives only in React memory.
      if (window.location.hash) {
        window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      }
    }
    function onHashChange(event: HashChangeEvent) {
      // Ignore queued events for a link already consumed or superseded.
      if (event.newURL === window.location.href) capture(true);
    }
    capture();
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [location]);

  if (session.state.kind === "restoring") return <SessionEntry state={session.state} refresh={session.refresh} />;
  if (!authenticated || user === null) {
    return <SignedOutInvitation hasToken={fragmentRead && token !== null && invitationId.length > 0} />;
  }
  if (!fragmentRead) {
    return <SessionEntry state={{ kind: "restoring" }} refresh={session.refresh} />;
  }

  return (
    <AppFrame
      active="invitation"
      user={user}
      gardenStatus={shellGardenStatus(gardens.state)}
      onUserAction={session.recordActivity}
    >
      {token === null || invitationId.length === 0 ? (
        <section className="invitation-card" role="alert" aria-labelledby="invitation-title">
          <div className="invitation-card__heading">
            <div>
              <p className="step-label">INVITATION</p>
              <h1 id="invitation-title">招待Tokenを確認できません</h1>
            </div>
          </div>
          <p>リンクを開き直してください。TokenはURLのqueryや保存領域から読み取りません。</p>
        </section>
      ) : (
        <InvitationCard
          key={JSON.stringify([invitationId, user.id, fragment?.revision])}
          invitationId={invitationId}
          token={token}
          userId={user.id}
          onUnauthorized={() => {
            if (
              revision.current === fragment?.revision &&
              !window.location.hash &&
              window.location.pathname === location.pathname
            ) session.refresh();
          }}
        />
      )}
    </AppFrame>
  );
}
