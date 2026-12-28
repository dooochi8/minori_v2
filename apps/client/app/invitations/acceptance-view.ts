import type { GardenState } from "../garden-model.js";
import type { InvitationConflictState } from "./accept";

export function acceptedInvitationMessage(gardens: GardenState, organizationId: string | null): string {
  if (gardens.kind === "loading") return "招待を受け入れました。園の所属を更新しています。";
  const joined = gardens.kind === "ready" ? gardens.gardens.find((garden) => garden.id === organizationId) : undefined;
  return joined === undefined ? "招待を受け入れました。" : `「${joined.name}」に参加しました。`;
}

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
      return { kind: "already_member", message: "この園にはすでに参加しています。" };
    case "revoked":
      return { kind: "revoked", message: "この招待は取り消されています。" };
    case "accepted":
    case "unknown":
      return { kind: "failed", message: "招待の状態を確認できませんでした。" };
  }
}
