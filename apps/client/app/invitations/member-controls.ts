import type { ManagementMember, ManagementRole } from "./model";

export const LAST_OWNER_REASON =
  "最後のownerのため、降格・退会できません。先に別のメンバーをownerにしてください。";
export const OWNER_ONLY_REASON =
  "ownerのRoleの変更と退会は、ownerだけが行えます。";
export const MEMBER_FORBIDDEN_MESSAGE =
  "この操作は許可されませんでした。最後のownerを降格・退会させる変更や、owner以外によるownerの付与・変更はできません。最新の状態を読み込み直しました。";

export type RoleControl =
  | Readonly<{ kind: "editable"; options: readonly ManagementRole[] }>
  | Readonly<{ kind: "locked"; reason: string | null }>;

export type ExitControl =
  | Readonly<{ kind: "available" }>
  | Readonly<{ kind: "locked"; reason: string | null }>;

export interface MemberControls {
  readonly role: RoleControl;
  readonly exit: ExitControl;
}

export type RoleChangeConfirmation =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "confirm"; message: string }>;

const OWNER_OPTIONS: readonly ManagementRole[] = ["owner", "admin", "member"];
const ADMIN_OPTIONS: readonly ManagementRole[] = ["admin", "member"];

export function activeOwnerCount(members: readonly ManagementMember[]): number {
  return members.filter((member) => member.role === "owner" && member.status === "active").length;
}

export function actorRole(
  members: readonly ManagementMember[],
  userId: string,
): ManagementRole | null {
  const actor = members.find((member) => member.userId === userId && member.status === "active");
  return actor?.role ?? null;
}

function locked(reason: string | null): Readonly<{ kind: "locked"; reason: string | null }> {
  return { kind: "locked", reason };
}

export function memberControls(
  actor: ManagementRole | null,
  target: ManagementMember,
  ownerCount: number,
): MemberControls {
  if (target.status !== "active" || actor === null || actor === "member") {
    return { role: locked(null), exit: locked(null) };
  }
  if (target.role === "owner") {
    if (actor !== "owner") return { role: locked(OWNER_ONLY_REASON), exit: locked(OWNER_ONLY_REASON) };
    if (ownerCount <= 1) return { role: locked(LAST_OWNER_REASON), exit: locked(LAST_OWNER_REASON) };
    return { role: { kind: "editable", options: OWNER_OPTIONS }, exit: { kind: "available" } };
  }
  return {
    role: { kind: "editable", options: actor === "owner" ? OWNER_OPTIONS : ADMIN_OPTIONS },
    exit: { kind: "available" },
  };
}

export function roleChangeConfirmation(
  target: ManagementMember,
  isSelf: boolean,
  nextRole: ManagementRole,
): RoleChangeConfirmation {
  if (nextRole === "owner") {
    return {
      kind: "confirm",
      message: `${target.name}さんをownerにしますか？ownerは園の削除・保持期間の変更ができます。`,
    };
  }
  if (isSelf && target.role === "owner") {
    return {
      kind: "confirm",
      message: `自分を${nextRole}に降格しますか？園の削除・保持期間の変更やownerの付与ができなくなります。`,
    };
  }
  return { kind: "none" };
}
