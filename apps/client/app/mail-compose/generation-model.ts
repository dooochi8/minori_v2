import { decodeTextDraft, type MailReplyDraft } from "@minori/contracts";

import type { TextRunState } from "../text-generation/hooks";

export type MailRunObservation =
  | Readonly<{ kind: "manual" }>
  | Readonly<{ kind: "waiting"; runId: string | null }>
  | Readonly<{ kind: "completed"; runId: string; reference: string; original: MailReplyDraft; settlementPending: boolean }>
  | Readonly<{ kind: "empty" | "refused" | "failed" | "cancelled"; runId: string }>
  | Readonly<{ kind: "acceptance_unknown"; runId: string | null }>
  | Readonly<{ kind: "error"; reason: string }>;

export function observeMailRun(state: TextRunState, runId: string | null): MailRunObservation {
  if (state.kind === "error") return state;
  if (state.kind === "acceptance_unknown") return { kind: "acceptance_unknown", runId };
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
  if (run.outcome === null && run.settlementStatus === "reconciliation_pending") return { kind: "acceptance_unknown", runId };
  if (run.outcome !== null && ["failed", "cancelled"].includes(run.status) && run.outcome.kind !== "completed") return { kind: run.outcome.kind, runId: run.runId };
  if (["queued", "running", "streaming"].includes(run.status)) return { kind: "waiting", runId };
  return { kind: "error", reason: "invalid" };
}

export interface MailEditBuffer {
  readonly draft: MailReplyDraft;
  readonly revision: number;
}
export type MailEditBuffers = ReadonlyMap<string, MailEditBuffer>;
export const MAIL_MANUAL_SLOT = "";

export function createMailEditBuffers(): MailEditBuffers {
  return new Map([[MAIL_MANUAL_SLOT, { draft: { subject: "", body: "" }, revision: 0 }]]);
}

export function activeMailEdit(buffers: MailEditBuffers, observation: MailRunObservation): MailEditBuffer | null {
  if (observation.kind === "manual") return buffers.get(MAIL_MANUAL_SLOT) ?? null;
  if (observation.kind !== "completed") return null;
  return buffers.get(observation.runId) ?? { draft: { ...observation.original }, revision: 0 };
}

export function rememberMailResult(buffers: MailEditBuffers, observation: MailRunObservation): MailEditBuffers {
  if (observation.kind !== "completed" || buffers.has(observation.runId)) return buffers;
  return new Map(buffers).set(observation.runId, { draft: { ...observation.original }, revision: 0 });
}

export function editMailBuffer(buffers: MailEditBuffers, observation: MailRunObservation, field: keyof MailReplyDraft, value: string): MailEditBuffers {
  const entry = activeMailEdit(buffers, observation);
  if (entry === null) return buffers;
  const key = observation.kind === "completed" ? observation.runId : MAIL_MANUAL_SLOT;
  return new Map(buffers).set(key, { draft: { ...entry.draft, [field]: value }, revision: entry.revision + 1 });
}

export function attachMailSource(buffers: MailEditBuffers, observation: MailRunObservation, content: string): MailEditBuffers {
  const entry = activeMailEdit(buffers, observation);
  if (entry === null || entry.draft.body.length > 0) return buffers;
  return editMailBuffer(buffers, observation, "body", content);
}

export function mailBuffersHaveContent(buffers: MailEditBuffers): boolean {
  return [...buffers.values()].some(({ draft }) => draft.subject.length > 0 || draft.body.length > 0);
}

export function mailRunLocation(search: string, runId: string | null): string {
  const next = new URLSearchParams(search);
  if (runId === null) next.delete("runId");
  else next.set("runId", runId);
  return `?${next.toString()}`;
}
