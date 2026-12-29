import { MAIL_TEXT_MAX_LENGTH, parseMailInput, type MailInputField } from "@minori/contracts";

import { editedComposeCheck, overLengthMessage, type ComposeCheckState } from "../compose-check.js";

export interface MailCheckDraft {
  readonly originalEmail: string;
  readonly replyPoints: string;
  readonly tone: string;
  readonly language: string;
}

export type MailCheckState = ComposeCheckState<MailInputField>;

export type MailCheckAction =
  | { readonly type: "edit" }
  | { readonly type: "continue"; readonly draft: MailCheckDraft }
  | { readonly type: "back" }
  | { readonly type: "confirm" };

export function createMailCheckState(): MailCheckState {
  return { phase: "input", error: null };
}

function fieldMessage(field: MailInputField, draft: MailCheckDraft): string {
  switch (field) {
    case "original_email":
      return overLengthMessage("受信したメール", draft.originalEmail, MAIL_TEXT_MAX_LENGTH) ?? "受信したメールを入力してください。";
    case "reply_points":
      return overLengthMessage("返信で伝える要点", draft.replyPoints, MAIL_TEXT_MAX_LENGTH) ?? "返信で伝える要点を入力してください。";
    case "tone":
      return "トーンを確認してください。";
    case "language":
      return "言語を確認してください。";
    default:
      return "入力内容を確認してください。";
  }
}

export function mailWire(draft: MailCheckDraft): {
  readonly original_email: string;
  readonly reply_points: string;
  readonly tone?: string;
  readonly language?: string;
} {
  return {
    original_email: draft.originalEmail,
    reply_points: draft.replyPoints,
    ...(draft.tone.length > 0 ? { tone: draft.tone } : {}),
    ...(draft.language.length > 0 ? { language: draft.language } : {}),
  };
}

export function reduceMailCheck(state: MailCheckState, action: MailCheckAction): MailCheckState {
  if (action.type === "edit") return editedComposeCheck(state);
  if (action.type === "back") {
    if (state.phase === "input") return state;
    return { phase: "input", error: null };
  }
  if (action.type === "continue") {
    if (state.phase !== "input") return state;
    const parsed = parseMailInput(mailWire(action.draft));
    if (parsed.kind === "rejected") return { phase: "input", error: { field: parsed.field, message: fieldMessage(parsed.field, action.draft) } };
    return { phase: "privacy", error: null };
  }
  if (state.phase !== "privacy") return state;
  return { phase: "confirmed", error: null };
}
