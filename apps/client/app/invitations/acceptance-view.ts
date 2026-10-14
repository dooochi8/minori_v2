import type { InvitationConflictState } from "./accept";

export function acceptanceViewForConflict(state: InvitationConflictState): Readonly<{
  kind: "expired" | "wrong_email" | "invalid_or_wrong_account" | "already_member" | "revoked" | "failed";
  message: string;
}> {
  switch (state) {
    case "expired":
      return { kind: "expired", message: "この招待の期限が切れています。" };
    case "wrong_email":
    case "invalid_or_wrong_account":
      return {
        kind: state,
        message: "招待リンクが無効か、招待先と異なるアカウントです。最新の招待メールと宛先を確認してください。",
      };
    case "already_member":
    case "accepted":
      return { kind: "already_member", message: "この園にはすでに参加しています。" };
    case "revoked":
      return { kind: "revoked", message: "この招待は取り消されています。" };
    case "unknown":
      return { kind: "failed", message: "招待の状態を確認できませんでした。" };
  }
}
