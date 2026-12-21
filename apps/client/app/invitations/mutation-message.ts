import { TERMS_CONSENT_REQUIRED_MESSAGE } from "../consent/required-copy.js";
import { MEMBER_FORBIDDEN_MESSAGE } from "./member-controls";
import type { MutationResult } from "./model";

export type MutationMessage = Readonly<{ kind: "ok" | "error"; text: string }>;

export type InvitationOperation = Readonly<{ kind: "create" | "resend" | "revoke"; email: string }>;

type FailedMutation = Exclude<MutationResult, { kind: "ok" }>;

function failureMessage(result: FailedMutation): MutationMessage {
  switch (result.kind) {
    case "unauthorized": return { kind: "error", text: "ログインの有効期限が切れました。ログインし直してください。" };
    case "consent_required": return { kind: "error", text: TERMS_CONSENT_REQUIRED_MESSAGE };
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

function invitationSuccessText(operation: InvitationOperation): string {
  switch (operation.kind) {
    case "create": return `${operation.email} に招待を送信しました。`;
    case "resend": return `${operation.email} に招待を再送しました。`;
    case "revoke": return `${operation.email} への招待を取り消しました。`;
  }
}

export function invitationMutationMessage(operation: InvitationOperation, result: MutationResult): MutationMessage {
  if (result.kind === "ok") {
    const text = invitationSuccessText(operation);
    return { kind: "ok", text: result.replayed ? `前回の操作結果を反映しました。${text}` : text };
  }
  if (result.kind === "conflict" && result.state === "already_invited") {
    return {
      kind: "error",
      text: `${operation.email} にはすでに招待中です。招待履歴の「再送」から送り直してください。役割を変えるときは、取り消してから招待し直してください。`,
    };
  }
  return failureMessage(result);
}

export function memberMutationMessage(result: MutationResult): MutationMessage {
  if (result.kind === "ok") return { kind: "ok", text: result.replayed ? "前回の操作結果を反映しました。" : "操作を反映しました。" };
  if (result.kind === "forbidden") return { kind: "error", text: MEMBER_FORBIDDEN_MESSAGE };
  return failureMessage(result);
}
