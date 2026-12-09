import "../invitations/styles.css";

import { useRef, useState, type FormEvent } from "react";
import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { GardenSelector } from "../garden-selector";
import { shellGardenStatus } from "../garden-model";
import {
  MANAGEMENT_ROLES,
  parseManagementRole,
  type InvitationRole,
  type InvitationStatus,
  type ManagementInvitation,
  type ManagementMember,
  type ManagementRole,
  type MutationResult,
} from "../invitations/model";
import {
  MEMBER_FORBIDDEN_MESSAGE,
  activeOwnerCount,
  lockReasons,
  memberControls,
  roleChangeConfirmation,
  viewerRole,
  type MemberControls,
} from "../invitations/member-controls";
import { useManagement, type ManagementState } from "../invitations/hooks";
import { MANAGER_ROLES_LABEL, ROLE_LABELS } from "../role-labels";
import { ExportPanel } from "../exports/export-panel";

export function meta() {
  return [
    { title: "園の管理 | minori" },
    { name: "description", content: "minoriの園メンバーと招待の管理" },
  ];
}

const INVITATION_STATUS_LABELS: Readonly<Record<InvitationStatus, string>> = {
  pending: "受け入れ待ち",
  accepted: "受け入れ済み",
  expired: "期限切れ",
  revoked: "取消済み",
};

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/u;

function mutationMessage(result: MutationResult): { kind: "ok" | "error"; text: string } {
  switch (result.kind) {
    case "ok": return { kind: "ok", text: result.replayed ? "前回の操作結果を反映しました。" : "操作を反映しました。" };
    case "unauthorized": return { kind: "error", text: "ログインの有効期限が切れました。ログインし直してください。" };
    case "forbidden": return { kind: "error", text: "この操作を行う権限がありません。" };
    case "conflict":
      if (result.state === "already_member") return { kind: "error", text: "このメールアドレスはすでに所属しています。" };
      if (result.state === "expired") return { kind: "error", text: "招待の期限が切れています。" };
      return { kind: "error", text: "状態が変わったため操作できません。最新情報を確認してください。" };
    case "rate_limited": return { kind: "error", text: "再送間隔が短すぎます。しばらく待ってください。" };
    case "delivery_unavailable": return { kind: "error", text: "配送設定が未接続のため、招待を送信できません。" };
    case "unavailable": return { kind: "error", text: "所属情報を現在利用できません。" };
    case "stale": return { kind: "error", text: "園またはログイン状態が切り替わったため結果を破棄しました。" };
    case "failed": return { kind: "error", text: result.message };
  }
}

function memberMutationMessage(result: MutationResult): { kind: "ok" | "error"; text: string } {
  return result.kind === "forbidden" ? { kind: "error", text: MEMBER_FORBIDDEN_MESSAGE } : mutationMessage(result);
}

function ManagementStatus({ state, onRetry }: { state: ManagementState; onRetry: () => void }) {
  if (state.kind === "loading") {
    return <div className="management-status" role="status" aria-live="polite"><p>園の管理情報を確認しています…</p></div>;
  }
  if (state.kind === "forbidden") {
    return <div className="management-status management-status--error" role="alert"><p>園の管理画面は{MANAGER_ROLES_LABEL}のみ利用できます。</p></div>;
  }
  if (state.kind === "failed") {
    return <div className="management-status management-status--error" role="alert"><p>{state.message}</p><button type="button" onClick={onRetry}>もう一度確認する</button></div>;
  }
  if (state.kind === "unconnected") {
    return <div className="management-status" role="status"><p>園を選択すると管理情報を表示します。</p></div>;
  }
  return null;
}

function InvitationForm({
  onCreate,
  pending,
}: {
  onCreate: (email: string, role: InvitationRole) => Promise<MutationResult>;
  pending: (key: string) => boolean;
}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InvitationRole>("member");
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submissionSequenceRef = useRef(0);
  const submissionRef = useRef<{ id: number; email: string; role: InvitationRole } | null>(null);
  const emailValueRef = useRef("");
  const roleValueRef = useRef<InvitationRole>("member");
  const operationKey = `create:${email.trim().toLowerCase()}:${role}`;
  const busy = submitting || pending(operationKey);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submissionRef.current !== null) return;
    const normalized = email.trim().toLowerCase();
    if (normalized.length === 0) {
      setMessage({ kind: "error", text: "招待先のメールアドレスを入力してください。" });
      return;
    }
    if (normalized.length > 254 || !EMAIL_PATTERN.test(normalized)) {
      setMessage({ kind: "error", text: "招待先のメールアドレスを確認してください。" });
      return;
    }
    const submission = {
      id: submissionSequenceRef.current + 1,
      email: normalized,
      role,
    } as const;
    submissionSequenceRef.current = submission.id;
    submissionRef.current = submission;
    setSubmitting(true);
    setMessage(null);
    try {
      const result = await onCreate(submission.email, submission.role);
      const inputStillMatches = emailValueRef.current.trim().toLowerCase() === submission.email && roleValueRef.current === submission.role;
      if (submissionRef.current?.id !== submission.id || !inputStillMatches) return;
      const next = mutationMessage(result);
      setMessage(next);
      if (next.kind === "ok") {
        emailValueRef.current = "";
        setEmail("");
      }
    } finally {
      if (submissionRef.current?.id === submission.id) {
        submissionRef.current = null;
        setSubmitting(false);
      }
    }
  }

  return (
    <form className="management-invite-form" onSubmit={submit} noValidate>
      <div>
        <p className="step-label">INVITE A MEMBER</p>
        <h2>メンバーを招待</h2>
      </div>
      <label className="management-field">
        <span>招待先メールアドレス</span>
        <input
          type="email"
          value={email}
          onChange={(event) => {
            emailValueRef.current = event.currentTarget.value;
            setEmail(event.currentTarget.value);
          }}
          disabled={busy}
          maxLength={254}
          autoComplete="email"
          required
        />
      </label>
      <label className="management-field">
        <span>付与する役割</span>
        <select value={role} onChange={(event) => {
          const nextRole = event.currentTarget.value as InvitationRole;
          roleValueRef.current = nextRole;
          setRole(nextRole);
        }} disabled={busy}>
          <option value="member">{ROLE_LABELS.member}</option>
          <option value="admin">{ROLE_LABELS.admin}</option>
        </select>
      </label>
      <p className="management-form-note">招待は7日間有効です。再送すると前の招待リンクは使えなくなります。</p>
      {message ? <p className={`management-form-message${message.kind === "error" ? " management-form-message--error" : ""}`} role={message.kind === "error" ? "alert" : "status"}>{message.text}</p> : null}
      <button type="submit" disabled={busy}>{busy ? "送信しています…" : "招待を送信"}</button>
    </form>
  );
}

function MemberRow({
  member,
  controls,
  isSelf,
  onChangeRole,
  onExit,
  pending,
}: {
  member: ManagementMember;
  controls: MemberControls;
  isSelf: boolean;
  onChangeRole: (membershipId: string, role: ManagementRole) => Promise<MutationResult>;
  onExit: (membershipId: string) => Promise<MutationResult>;
  pending: (key: string) => boolean;
}) {
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const roleKey = `role:${member.membershipId}:`;
  const roleBusy = MANAGEMENT_ROLES.some((role) => pending(`${roleKey}${role}`));
  const exitKey = `exit:${member.membershipId}`;
  const roleOptions = controls.role.kind === "editable" ? controls.role.options : [member.role];
  const reasonId = `member-lock-${member.membershipId}`;
  const reasons = lockReasons(controls);
  const describedBy = reasons.length > 0 ? reasonId : undefined;

  async function changeRole(role: ManagementRole) {
    if (member.role === role || controls.role.kind !== "editable") return;
    const confirmation = roleChangeConfirmation(member, isSelf ? "self" : "other", role);
    if (confirmation.kind === "confirm" && !window.confirm(confirmation.message)) return;
    const result = await onChangeRole(member.membershipId, role);
    setMessage(memberMutationMessage(result));
  }

  async function exit() {
    if (controls.exit.kind !== "available") return;
    if (!window.confirm(`${member.name}さんを園から退会させますか？`)) return;
    const result = await onExit(member.membershipId);
    setMessage(memberMutationMessage(result));
  }

  return (
    <li className="management-row">
      <div className="management-row__identity">
        <strong>{member.name}</strong>
        <span>{member.email} · {member.status === "active" ? "在籍中" : "停止中"}</span>
        {describedBy ? <span id={reasonId}>{reasons.join(" ")}</span> : null}
        {message ? <span className={message.kind === "error" ? "management-form-message--error" : "management-form-message"} role={message.kind === "error" ? "alert" : "status"}>{message.text}</span> : null}
      </div>
      <label className="management-field">
        <span className="sr-only">{member.name}さんの役割</span>
        <select value={member.role} onChange={(event) => void changeRole(parseManagementRole(event.currentTarget.value) ?? member.role)} disabled={controls.role.kind !== "editable" || roleBusy} aria-describedby={describedBy}>
          {roleOptions.map((role) => <option key={role} value={role}>{ROLE_LABELS[role]}</option>)}
        </select>
      </label>
      <div className="management-row__actions">
        <button type="button" data-danger="true" onClick={() => void exit()} disabled={controls.exit.kind !== "available" || pending(exitKey)} aria-describedby={describedBy}>{pending(exitKey) ? "処理中…" : "退会"}</button>
      </div>
    </li>
  );
}

function InvitationRow({
  invitation,
  onResend,
  onRevoke,
  pending,
}: {
  invitation: ManagementInvitation;
  onResend: (id: string) => Promise<MutationResult>;
  onRevoke: (id: string) => Promise<MutationResult>;
  pending: (key: string) => boolean;
}) {
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const resendKey = `resend:${invitation.id}`;
  const revokeKey = `revoke:${invitation.id}`;
  async function resend() {
    const result = await onResend(invitation.id);
    setMessage(mutationMessage(result));
  }
  async function revoke() {
    if (!window.confirm("この招待を取り消しますか？受諾できなくなります。")) return;
    const result = await onRevoke(invitation.id);
    setMessage(mutationMessage(result));
  }
  const expires = new Date(invitation.expiresAt).toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo" });
  return (
    <li className="management-row management-invitation-row">
      <div className="management-row__identity">
        <strong>{invitation.email}</strong>
        <span>{ROLE_LABELS[invitation.role]} · {INVITATION_STATUS_LABELS[invitation.status]} · {expires}まで</span>
        {message ? <span className={message.kind === "error" ? "management-form-message--error" : "management-form-message"} role={message.kind === "error" ? "alert" : "status"}>{message.text}</span> : null}
      </div>
      <span className={`management-badge${invitation.deliveryStatus === "failed" ? " management-badge--failed" : ""}`}>{invitation.deliveryStatus === "failed" ? "配送失敗" : invitation.deliveryStatus === "sent" ? "配送済み" : invitation.deliveryStatus === "queued" ? "配送待ち" : "配送状況未確認"}</span>
      <div className="management-row__actions">
        <button type="button" onClick={() => void resend()} disabled={invitation.status !== "pending" || pending(resendKey)}>{pending(resendKey) ? "再送中…" : "再送"}</button>
        <button type="button" data-danger="true" onClick={() => void revoke()} disabled={invitation.status !== "pending" || pending(revokeKey)}>{pending(revokeKey) ? "取消中…" : "取消"}</button>
      </div>
    </li>
  );
}

export default function Members() {
  const session = useSession();
  const user = session.state.kind === "authenticated" ? session.state.session.user : null;
  const authenticated = user !== null;
  const gardens = useGardens({
    enabled: authenticated,
    identityKey: user?.id ?? "",
    onUnauthorized: session.refresh,
  });
  const gardenState = gardens.state;
  const selectedGarden = gardenState.kind === "ready"
    ? gardenState.gardens.find((garden) => garden.id === gardenState.selectedGardenId)
    : undefined;
  const management = useManagement({
    enabled: authenticated && selectedGarden !== undefined,
    identityKey: `${user?.id ?? ""}:${selectedGarden?.id ?? ""}`,
    userId: user?.id ?? "",
    organizationId: selectedGarden?.id ?? "",
    onUnauthorized: session.refresh,
  });

  if (!authenticated || user === null) return <SessionEntry state={session.state} refresh={session.refresh} />;

  const data = management.state.kind === "ready"
    ? management.state
    : { members: [], invitations: [] };
  const viewer = viewerRole(data.members, user.id);
  const ownerCount = activeOwnerCount(data.members);
  const changeRole = async (membershipId: string, role: ManagementRole): Promise<MutationResult> => {
    const result = await management.changeRole(membershipId, role);
    const changedSelf = data.members.some((member) => member.membershipId === membershipId && member.userId === user.id);
    if (result.kind === "ok" && changedSelf) gardens.revalidate();
    return result;
  };

  return (
    <AppFrame
      active="members"
      user={user}
      gardenStatus={shellGardenStatus(gardens.state)}
      onUserAction={session.recordActivity}
    >
      <div className="management-page">
        <header className="management-heading">
          <p className="eyebrow">GARDEN MANAGEMENT</p>
          <h1>園の管理</h1>
          <p>所属メンバーと招待を確認します。</p>
        </header>

        <GardenSelector state={gardens.state} onSelect={gardens.choose} onRetry={gardens.refresh} />
        <ManagementStatus state={management.state} onRetry={management.refresh} />

        {management.state.kind === "ready" || management.state.kind === "empty" ? (
          <div className="management-grid">
            <InvitationForm onCreate={management.create} pending={management.isPending} />

            <section className="management-card" aria-labelledby="members-title">
              <div className="management-card__heading">
                <div><p className="step-label">CURRENT MEMBERS</p><h2 id="members-title">メンバー</h2></div>
                <span className="management-count">{data.members.length}人</span>
              </div>
              {data.members.length === 0 ? <p className="management-list__empty">現在のメンバーはいません。</p> : (
                <ul className="management-list__items">
                  {data.members.map((member) => <MemberRow key={member.membershipId} member={member} controls={memberControls({ viewer, isSelf: member.userId === user.id, target: member, ownerCount })} isSelf={member.userId === user.id} onChangeRole={changeRole} onExit={management.exit} pending={management.isPending} />)}
                </ul>
              )}
            </section>

            <section className="management-list" aria-labelledby="invitations-title">
              <div className="management-list__heading">
                <div><p className="step-label">INVITATIONS</p><h2 id="invitations-title">招待履歴</h2></div>
                <span className="management-count">{data.invitations.length}件</span>
              </div>
              {data.invitations.length === 0 ? <p className="management-list__empty">現在有効な招待はありません。</p> : (
                <ul className="management-list__items">
                  {data.invitations.map((invitation) => <InvitationRow key={invitation.id} invitation={invitation} onResend={management.resend} onRevoke={management.revoke} pending={management.isPending} />)}
                </ul>
              )}
            </section>
          </div>
        ) : null}

        {management.state.kind === "ready" && viewer === "owner" && selectedGarden !== undefined ? (
          <ExportPanel
            key={JSON.stringify(["export", user.id, selectedGarden.id])}
            organizationId={selectedGarden.id}
            scope="organization_management"
            title="園の管理データを書き出す"
            description={`メンバー、受け入れ待ちの招待、保持期間、園で共有された内容をファイルに保存します。職員が共有していない下書きや結果は含まれません。書き出せるのは${ROLE_LABELS.owner}だけです。`}
            onUnauthorized={session.refresh}
          />
        ) : null}
      </div>
    </AppFrame>
  );
}
