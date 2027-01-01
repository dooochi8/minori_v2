import { AI_APPS } from "../app-shell-model";
import { TERMS_CONSENT_REQUIRED_COPY } from "../consent/required-copy.js";

import type { AiRunPageError } from "./hooks";
import type { AiRunRecord, AiRunStatus } from "./model";

const FEATURE_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  AI_APPS.map((app) => [app.id, app.name]),
);

export type RunStateTone = "ok" | "warn" | "error" | "muted";

export type RunStateChip = Readonly<{ label: string; tone: RunStateTone }>;

const STATUS_CHIPS: Readonly<Record<AiRunStatus, RunStateChip>> = {
  queued: { label: "受付済み", tone: "warn" },
  running: { label: "準備中", tone: "warn" },
  streaming: { label: "生成中", tone: "warn" },
  succeeded: { label: "完了", tone: "ok" },
  failed: { label: "失敗", tone: "error" },
  cancelled: { label: "キャンセル", tone: "muted" },
};

const RECONCILIATION_PENDING: RunStateChip = { label: "精算確認待ち", tone: "warn" };
const SETTLEMENT_PENDING: RunStateChip = { label: "精算待ち", tone: "warn" };

export function featureLabel(featureId: string): string {
  return FEATURE_LABELS[featureId] ?? "AI App";
}

export function runStateChip(run: Pick<AiRunRecord, "status" | "settlementStatus">): RunStateChip {
  if (run.settlementStatus === "reconciliation_pending") return RECONCILIATION_PENDING;
  if (run.status === "succeeded" && run.settlementStatus !== "settled") return SETTLEMENT_PENDING;
  return STATUS_CHIPS[run.status];
}

export function runStateLabel(run: Pick<AiRunRecord, "status" | "settlementStatus">): string {
  return runStateChip(run).label;
}

export function historyErrorTitle(reason: AiRunPageError): string {
  switch (reason) {
    case "forbidden": return "この園のAI結果を表示できません";
    case "unauthorized": return "ログインの有効期限が切れています";
    case "consent_required": return TERMS_CONSENT_REQUIRED_COPY.title;
    case "unavailable": return "AI結果に接続できません";
    case "identity_mismatch": return "現在の園・アカウントとこの結果が一致しません";
    case "identity_unavailable":
    case "not_found":
    case "invalid": return "AI結果を取得できません";
  }
}

const RETRYABLE_HISTORY_ERRORS = {
  unavailable: true,
  invalid: true,
  not_found: true,
  forbidden: false,
  unauthorized: false,
  consent_required: false,
  identity_mismatch: false,
  identity_unavailable: false,
} as const satisfies Record<AiRunPageError, boolean>;

export function canRetryHistory(reason: AiRunPageError): boolean {
  return RETRYABLE_HISTORY_ERRORS[reason];
}
