import { decodeTextDraft, type MailReplyDraft } from "@minori/contracts";

import type { UnconfirmedReason } from "../acceptance-recovery/table.js";
import { aiRunDetailPath } from "../ai-results/paths.js";
import { selectGarden, type GardenState } from "../garden-model.js";
import type { TextClientError } from "../organization-http.js";
import type { TextRunState, TextSubmissionRejection, TextSubmissionResult } from "../text-generation/hooks";

export type MailRunObservation =
  | Readonly<{ kind: "manual" }>
  | Readonly<{ kind: "waiting"; runId: string | null }>
  | Readonly<{ kind: "observation_failed"; runId: string }>
  | Readonly<{ kind: "completed"; runId: string; reference: string; original: MailReplyDraft; settlementPending: boolean }>
  | Readonly<{ kind: "empty" | "refused" | "failed" | "cancelled"; runId: string }>
  | Readonly<{ kind: "acceptance_unknown"; runId: string | null; unconfirmed?: UnconfirmedReason }>
  | Readonly<{ kind: "settlement_unknown"; runId: string }>
  | Readonly<{ kind: "error"; reason: string }>;

const MAIL_ACCESS_LOST_REASONS: readonly string[] = ["unauthorized", "forbidden", "identity_mismatch"];

export function mailAccessLost(reason: string): boolean {
  return MAIL_ACCESS_LOST_REASONS.includes(reason);
}

const COPY_REVOKES = {
  unauthorized: true,
  consent_required: false,
  forbidden: true,
  conflict: false,
  not_found: false,
  unknown: false,
  invalid: false,
  unavailable: false,
} as const satisfies Record<TextClientError["code"], boolean>;

export function mailCopyRevokes(code: TextClientError["code"]): boolean {
  return COPY_REVOKES[code];
}

export function observeMailRun(state: TextRunState<"mail">, runId: string | null): MailRunObservation {
  if (state.kind === "observation_failed") return { kind: "observation_failed", runId: state.target.runId };
  if (state.kind === "error") return state;
  if (state.kind === "acceptance_unknown") return { ...state, runId };
  if (state.kind === "idle" && runId === null) return { kind: "manual" };
  if (state.kind !== "ready" || state.run.runId !== runId) return { kind: "waiting", runId };
  const run = state.run;
  if (run.featureId !== "mail") return { kind: "error", reason: "invalid" };
  if (run.status === "succeeded") {
    const result = run.result;
    if (result === null || result.kind === "image") return { kind: "error", reason: "invalid" };
    const original = decodeTextDraft("mail", result.content);
    if (run.outcome?.kind !== "completed" || original === null || original.subject.trim().length === 0 || original.body.trim().length === 0 || !["settled", "reconciliation_pending"].includes(run.settlementStatus)) return { kind: "error", reason: "invalid" };
    return { kind: "completed", runId: run.runId, reference: result.reference, original, settlementPending: run.settlementStatus === "reconciliation_pending" };
  }
  if (run.settlementStatus === "reconciliation_pending") return { kind: "settlement_unknown", runId: run.runId };
  if (run.outcome !== null && ["failed", "cancelled"].includes(run.status) && run.outcome.kind !== "completed") return { kind: run.outcome.kind, runId: run.runId };
  if (["queued", "running", "streaming"].includes(run.status)) return { kind: "waiting", runId };
  return { kind: "error", reason: "invalid" };
}

const REJECTED_BEFORE_REQUEST = {
  busy: true,
  feature_unavailable: true,
  invalid_parent: true,
  run_selected: true,
  not_ready: true,
  storage_unavailable: true,
  unauthorized: false,
  consent_required: false,
  forbidden: false,
  not_found: false,
  conflict: false,
  unknown: false,
  invalid: false,
  unavailable: false,
} as const satisfies Record<TextSubmissionRejection, boolean>;

export function mailSubmissionChangesNotice(result: TextSubmissionResult<"mail">): boolean {
  switch (result.kind) {
    case "accepted":
    case "acceptance_unknown":
      return true;
    case "rejected":
      return !REJECTED_BEFORE_REQUEST[result.reason];
    case "quota_rejected":
    case "suspended_rejected":
    case "request_rejected":
    case "superseded":
      return false;
  }
}

export interface MailManualEdit {
  readonly draft: MailReplyDraft;
  readonly revision: number;
}

export function createMailManualEdit(): MailManualEdit {
  return { draft: { subject: "", body: "" }, revision: 0 };
}

export function editMailManualField(edit: MailManualEdit, field: keyof MailReplyDraft, value: string): MailManualEdit {
  return { draft: { ...edit.draft, [field]: value }, revision: edit.revision + 1 };
}

export function attachMailSource(edit: MailManualEdit, content: string): MailManualEdit {
  return edit.draft.body.length === 0 ? editMailManualField(edit, "body", content) : edit;
}

export type MailManualToggle = "hidden" | "available" | "locked";

export interface MailManualEditor {
  readonly visible: boolean;
  readonly toggle: MailManualToggle;
}

export function mailManualEditor(state: Readonly<{ active: boolean; open: boolean; hasContent: boolean }>): MailManualEditor {
  if (!state.active) return { visible: false, toggle: "hidden" };
  if (state.hasContent) return { visible: true, toggle: "locked" };
  return { visible: state.open, toggle: "available" };
}

export interface MailArtifact {
  readonly runId: string;
  readonly artifactId: string;
}

export function rememberMailArtifact(artifacts: readonly MailArtifact[], observation: MailRunObservation): readonly MailArtifact[] {
  if (observation.kind !== "completed" || artifacts.some((entry) => entry.runId === observation.runId)) return artifacts;
  return [...artifacts, { runId: observation.runId, artifactId: observation.reference }];
}

export interface MailReturnTarget {
  readonly runId: string;
  readonly position: number;
}

export type MailKeptEditTargets =
  | Readonly<{ kind: "results"; currentPosition: number | null; results: readonly MailReturnTarget[] }>
  | Readonly<{ kind: "results_and_manual"; currentPosition: number | null; results: readonly MailReturnTarget[] }>
  | Readonly<{ kind: "manual" }>;

export function mailKeptEditTargets(artifacts: readonly MailArtifact[], currentRunId: string | null, manualReturn: boolean): MailKeptEditTargets | null {
  const numbered = artifacts.map(({ runId }, index) => ({ runId, position: index + 1 }));
  const results = numbered.filter((entry) => entry.runId !== currentRunId);
  if (results.length === 0) return manualReturn ? { kind: "manual" } : null;
  const currentPosition = numbered.find((entry) => entry.runId === currentRunId)?.position ?? null;
  return { kind: manualReturn ? "results_and_manual" : "results", currentPosition, results };
}

export function mailSourceLocation(search: string, runId: string, organizationId: string): string {
  const next = new URLSearchParams(search);
  next.delete("sourceRunId");
  next.set("runId", runId);
  next.set("organizationId", organizationId);
  return `?${next.toString()}`;
}

export function mailRunLocation(search: string, runId: string | null): string {
  const next = new URLSearchParams(search);
  if (runId === null) next.delete("runId");
  else next.set("runId", runId);
  return `?${next.toString()}`;
}

export function selectMailGarden(state: GardenState, params: URLSearchParams): GardenState {
  const organizationId = params.get("organizationId");
  return (params.get("runId") || params.get("sourceRunId")) && organizationId ? selectGarden(state, organizationId) : state;
}

export function mailResultScopeInvalid(state: GardenState, params: URLSearchParams): boolean {
  if ((!params.has("runId") && !params.has("sourceRunId")) || state.kind !== "ready") return false;
  const organizationId = params.get("organizationId");
  return !organizationId || !state.gardens.some((garden) => garden.id === organizationId);
}

export type MailComposeReturn =
  | Readonly<{ navigation: "home" }>
  | Readonly<{ navigation: "runs"; to: string }>;

export function mailComposeReturn(state: GardenState, params: URLSearchParams): MailComposeReturn {
  const runId = params.get("sourceRunId") ?? "";
  if (runId.length === 0 || state.kind !== "ready" || mailResultScopeInvalid(state, params)) return { navigation: "home" };
  return { navigation: "runs", to: aiRunDetailPath(runId, params.get("organizationId") ?? "") };
}
