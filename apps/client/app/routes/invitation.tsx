import "../invitations/styles.css";

import { useRef, useState } from "react";
import { useKeyedLayoutSubscription } from "../platform/use-keyed-subscription.js";
import { Link, useLocation, useParams } from "react-router";
import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import type { GardenState } from "../garden-model";
import { acceptedInvitationMessage } from "../invitations/acceptance-view";
import { useInvitationAcceptance } from "../invitations/hooks";
import { invitationSessionEntry } from "../invitations/signed-out";
import {
  invitationNavigationStamp,
  readInvitationTokenFromFragment,
  shouldReadInvitationFragment,
} from "../invitations/token";
import { PhraseText } from "../phrase-text";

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

function InvitationCard({
  invitationId,
  token,
  userId,
  gardenState,
  onSessionRecheck,
  onMembershipConfirmed,
}: {
  invitationId: string;
  token: string;
  userId: string;
  gardenState: GardenState;
  onSessionRecheck: () => void;
  onMembershipConfirmed: () => void;
}) {
  const acceptance = useInvitationAcceptance(invitationId, token, userId, { onSessionRecheck, onMembershipConfirmed });
  const state = acceptance.state;
  return (
    <section className="invitation-card" aria-labelledby="invitation-title">
      <div className="invitation-card__heading">
        <div>
          <h1 id="invitation-title"><PhraseText phrases={["園への", "招待を", "確認"]} /></h1>
        </div>
      </div>
      {state.kind === "accepted" ? (
        <>
          <p className="form-message form-message--accepted" role="status">{acceptedInvitationMessage(gardenState, state.organizationId)}</p>
          <p><Link className="text-link" to="/">ホームを開く</Link></p>
        </>
      ) : null}
      {state.kind === "idle" ? (
        <>
          <p>確認済みのアカウントでこの招待を受け入れます。招待リンクの内容は画面に表示せず、保存もしません。</p>
          <button type="button" onClick={() => void acceptance.accept()}>招待を受け入れる</button>
        </>
      ) : null}
      {state.kind === "submitting" ? <p role="status" aria-live="polite">招待を確認しています…</p> : null}
      {state.kind === "unauthorized" ? <p className="form-message form-message--error" role="alert">ログインの有効期限が切れました。ログインし直してください。</p> : null}
      {state.kind === "consent_required" || state.kind === "forbidden" || state.kind === "expired" || state.kind === "wrong_email" || state.kind === "invalid_or_wrong_account" || state.kind === "already_member" || state.kind === "revoked" || state.kind === "failed" ? <p className="form-message form-message--error" role="alert">{state.message}</p> : null}
      {state.kind !== "accepted" && state.kind !== "idle" && state.kind !== "submitting" ? <button type="button" onClick={() => void acceptance.accept()}>もう一度確認する</button> : null}
    </section>
  );
}

function removeTokenFragmentKeepingRouterHistoryState() {
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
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
  const signedInUserId = session.state.kind === "authenticated" ? session.state.session.user.id : null;
  const gardens = useGardens({
    enabled: signedInUserId !== null,
    identityKey: signedInUserId ?? "",
    onUnauthorized: session.refresh,
  });

  useKeyedLayoutSubscription(JSON.stringify([location.key, location.pathname, location.search, location.hash]), (signal) => {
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
      if (window.location.hash) removeTokenFragmentKeepingRouterHistoryState();
    }
    function captureOnlyLatestLink(event: HashChangeEvent) {
      const consumedOrSuperseded = event.newURL !== window.location.href;
      if (!consumedOrSuperseded) capture(true);
    }
    capture();
    window.addEventListener("hashchange", captureOnlyLatestLink, { signal });
  });

  if (session.state.kind !== "authenticated") {
    return invitationSessionEntry(
      { state: session.state, refresh: session.refresh },
      fragmentRead && token !== null && invitationId.length > 0,
    );
  }
  const { user } = session.state.session;
  if (!fragmentRead) {
    return <SessionEntry state={{ kind: "restoring" }} refresh={session.refresh} />;
  }

  return (
    <AppFrame
      active="invitation"
      user={user}
      gardenState={gardens.state}
      onUserAction={session.recordActivity}
    >
      {token === null || invitationId.length === 0 ? (
        <section className="invitation-card" role="alert" aria-labelledby="invitation-title">
          <div className="invitation-card__heading">
            <div>
              <h1 id="invitation-title"><PhraseText phrases={["招待リンクを", "確認できません"]} /></h1>
            </div>
          </div>
          <p>招待メールのリンクをそのまま開き直してください。</p>
        </section>
      ) : (
        <InvitationCard
          key={JSON.stringify([invitationId, user.id, fragment?.revision])}
          invitationId={invitationId}
          token={token}
          userId={user.id}
          gardenState={gardens.state}
          onMembershipConfirmed={gardens.revalidate}
          onSessionRecheck={() => {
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
