import { AI_APPS } from "../app-shell-model";

import type { AiRunRecord, AiRunStatus } from "./model";

export const FEATURE_LABELS: Record<string, string> = Object.fromEntries(
  AI_APPS.map((app) => [app.id, app.name]),
);

const STATUS_LABELS: Record<AiRunStatus, string> = {
  queued: "受付済み",
  running: "準備中",
  streaming: "生成中",
  succeeded: "完了",
  failed: "失敗",
  cancelled: "キャンセル",
};

export function statusLabel(status: AiRunStatus): string {
  return STATUS_LABELS[status];
}

export function featureLabel(featureId: string): string {
  return FEATURE_LABELS[featureId] ?? "AI App";
}

export function runStateLabel(run: Pick<AiRunRecord, "status" | "settlementStatus">): string {
  if (run.settlementStatus === "reconciliation_pending") return "精算確認待ち";
  return run.status === "succeeded" && run.settlementStatus !== "settled" ? "精算待ち" : statusLabel(run.status);
}
