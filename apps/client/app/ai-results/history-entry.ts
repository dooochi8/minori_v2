import {
  AI_RUN_HISTORY_TITLE_UNAVAILABLE_MESSAGE,
  aiRunHistoryTitleRule,
  normalizeAiRunHistoryTitle,
  type AiRunHistoryEntryChange,
} from "@minori/contracts";

import { isConsentRequiredCode, readRejectionCode } from "../api-mutation.js";
import { readBoundedJson } from "../bounded-json.js";
import { TERMS_CONSENT_REQUIRED_MESSAGE } from "../consent/required-copy.js";
import { parseAiRunHistoryItem, type AiRunHistoryItem, type AiRunRequest } from "./model";

export type { AiRunHistoryEntryChange };

const ENTRY_RESPONSE_LIMITS = {
  maxBytes: 16 * 1024,
  tooLargeError: "AI_RUN_HISTORY_ENTRY_RESPONSE_TOO_LARGE",
  missingBodyError: "AI_RUN_HISTORY_ENTRY_RESPONSE_BODY_MISSING",
};

export type AiRunHistoryEntryUpdateResult =
  | Readonly<{ kind: "ready"; item: AiRunHistoryItem }>
  | Readonly<{ kind: "invalid_title" }>
  | Readonly<{ kind: "title_unavailable" }>
  | Readonly<{ kind: "unauthorized" }>
  | Readonly<{ kind: "consent_required" }>
  | Readonly<{ kind: "not_found" }>
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "invalid" }>;

export type AiRunHistoryEntryFailure = Exclude<AiRunHistoryEntryUpdateResult, { kind: "ready" }>["kind"];

function requestBody(change: AiRunHistoryEntryChange): AiRunHistoryEntryChange | null {
  if (change.title === undefined || change.title === null) return change;
  const title = normalizeAiRunHistoryTitle(change.title);
  return title === null ? null : { ...change, title };
}

async function failure(response: Response, titleSent: boolean): Promise<AiRunHistoryEntryUpdateResult> {
  const { status } = response;
  if (status === 403 && isConsentRequiredCode(await readRejectionCode(response, ENTRY_RESPONSE_LIMITS))) return { kind: "consent_required" };
  if (status === 400 && titleSent) return { kind: "invalid_title" };
  if (status === 409 && titleSent) return { kind: "title_unavailable" };
  if (status === 401) return { kind: "unauthorized" };
  if (status === 404) return { kind: "not_found" };
  if (status === 503) return { kind: "unavailable" };
  return { kind: "invalid" };
}

export async function updateAiRunHistoryEntry(
  request: AiRunRequest,
  item: AiRunHistoryItem,
  change: AiRunHistoryEntryChange,
): Promise<AiRunHistoryEntryUpdateResult> {
  const body = requestBody(change);
  if (body === null) return { kind: "invalid_title" };
  try {
    const response = await request(`/api/v1/ai-runs/${encodeURIComponent(item.runId)}`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) return await failure(response, typeof body.title === "string");
    const updated = parseAiRunHistoryItem(await readBoundedJson(response, ENTRY_RESPONSE_LIMITS));
    if (
      updated === null ||
      updated.runId !== item.runId ||
      updated.organizationId !== item.organizationId ||
      updated.userId !== item.userId
    ) {
      return { kind: "invalid" };
    }
    return { kind: "ready", item: updated };
  } catch {
    return { kind: "invalid" };
  }
}

export function failureMessage(kind: AiRunHistoryEntryFailure): string {
  switch (kind) {
    case "invalid_title": return aiRunHistoryTitleRule();
    case "title_unavailable": return AI_RUN_HISTORY_TITLE_UNAVAILABLE_MESSAGE;
    case "unauthorized": return "ログインの有効期限が切れています。再度ログインしてください。";
    case "consent_required": return TERMS_CONSENT_REQUIRED_MESSAGE;
    case "not_found": return "この結果は見つかりませんでした。履歴を読み直してください。";
    case "unavailable": return "いまは変更できません。時間をおいてもう一度お試しください。";
    case "invalid": return "変更できませんでした。もう一度お試しください。";
  }
}

export function changeNotice(name: string, change: AiRunHistoryEntryChange): string {
  if (change.archived === true) return `「${name}」をアーカイブしました。`;
  if (change.archived === false) return `「${name}」をアーカイブから戻しました。`;
  if (change.pinned === true) return `「${name}」をピン留めしました。`;
  if (change.pinned === false) return `「${name}」のピン留めを外しました。`;
  return `タイトルを「${name}」にしました。`;
}
