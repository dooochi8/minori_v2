import { ROLE_LABELS } from "../role-labels";
import { MANAGEMENT_ROLES, type ManagementMember, type ManagementRole } from "./model";

export const LAST_OWNER_REASON =
  `最後の${ROLE_LABELS.owner}のため、降格・退会できません。先に別のメンバーを${ROLE_LABELS.owner}にしてください。`;
export const OWNER_ONLY_REASON =
  `${ROLE_LABELS.owner}の役割の変更と退会は、${ROLE_LABELS.owner}だけが行えます。`;
export const SELF_EXIT_REASON =
  "自分の退会はこの画面では行えません。";
export const MEMBER_FORBIDDEN_MESSAGE =
  `権限または所属の状態が変わったため、この操作は許可されませんでした。最後の${ROLE_LABELS.owner}の降格・退会や、${ROLE_LABELS.owner}以外による${ROLE_LABELS.owner}の付与・変更はできません。最新の状態を読み込み直します。`;

function personalAiKeyReminder(target: ManagementMember): string {
  return `${target.name}さんが個人の契約のAPIキーを園に登録していれば、ブラウザでminoriを開き、設定の画面で差し替えてください。`;
}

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

export interface MemberControlsInput {
  readonly viewer: ManagementRole | null;
  readonly isSelf: boolean;
  readonly target: ManagementMember;
  readonly ownerCount: number;
}

export type RoleChangeConfirmation =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "confirm"; message: string }>;

const ADMIN_OPTIONS: readonly ManagementRole[] = ["admin", "member"];

export function activeOwnerCount(members: readonly ManagementMember[]): number {
  return members.filter((member) => member.role === "owner" && member.status === "active").length;
}

export function viewerRole(
  members: readonly ManagementMember[],
  userId: string,
): ManagementRole | null {
  const viewer = members.find((member) => member.userId === userId && member.status === "active");
  return viewer?.role ?? null;
}

function locked(reason: string | null): Readonly<{ kind: "locked"; reason: string | null }> {
  return { kind: "locked", reason };
}

function roleControl({ viewer, target, ownerCount }: MemberControlsInput): RoleControl {
  if (target.role === "owner") {
    if (viewer !== "owner") return locked(OWNER_ONLY_REASON);
    if (ownerCount <= 1) return locked(LAST_OWNER_REASON);
  }
  return { kind: "editable", options: viewer === "owner" ? MANAGEMENT_ROLES : ADMIN_OPTIONS };
}

function exitControl({ viewer, isSelf, target, ownerCount }: MemberControlsInput): ExitControl {
  if (target.role === "owner") {
    if (viewer !== "owner") return locked(OWNER_ONLY_REASON);
    if (ownerCount <= 1) return locked(LAST_OWNER_REASON);
  }
  if (isSelf) return locked(SELF_EXIT_REASON);
  return { kind: "available" };
}

export function memberControls(input: MemberControlsInput): MemberControls {
  if (input.target.status !== "active" || input.viewer === null || input.viewer === "member") {
    return { role: locked(null), exit: locked(null) };
  }
  return { role: roleControl(input), exit: exitControl(input) };
}

export function lockReasons(controls: MemberControls): readonly string[] {
  const reasons = [controls.role, controls.exit].flatMap((control) =>
    control.kind === "locked" && control.reason !== null ? [control.reason] : [],
  );
  return [...new Set(reasons)];
}

export function roleChangeConfirmation(
  target: ManagementMember,
  subject: "self" | "other",
  nextRole: ManagementRole,
): RoleChangeConfirmation {
  if (nextRole === "owner") {
    return {
      kind: "confirm",
      message: `${target.name}さんを${ROLE_LABELS.owner}にしますか？${ROLE_LABELS.owner}は園の削除・保持期間の変更ができます。`,
    };
  }
  if (subject === "self" && target.role === "owner") {
    return {
      kind: "confirm",
      message: `自分を${ROLE_LABELS[nextRole]}に降格しますか？園の削除・保持期間の変更や${ROLE_LABELS.owner}の付与ができなくなります。個人の契約のAPIキーを園に登録していれば、降格の前に、ブラウザでminoriを開き、設定の画面で差し替えてください。`,
    };
  }
  if (subject === "self" && target.role === "admin" && nextRole === "member") {
    return {
      kind: "confirm",
      message: `自分を${ROLE_LABELS.member}に降格しますか？園の管理画面を使えなくなります。`,
    };
  }
  if (target.role === "owner") {
    return {
      kind: "confirm",
      message: `${target.name}さんを${ROLE_LABELS[nextRole]}に降格しますか？${personalAiKeyReminder(target)}`,
    };
  }
  return { kind: "none" };
}

export function exitConfirmation(target: ManagementMember): string {
  const question = `${target.name}さんを園から退会させますか？`;
  return target.role === "owner" ? `${question}${personalAiKeyReminder(target)}` : question;
}
