import { useCallback, useMemo, useRef, useState } from "react";
import { selectGarden, type GardenTextStop, type GardenState } from "../garden-model.js";
import { AI_FEATURE_SUSPENDED_MESSAGE, EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE, ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE, ORGANIZATION_SEARCH_COST_STOPPED_MESSAGE, type TextFeatureId } from "@minori/contracts";
import { isReplayRefusal, isRequestRejectionReason, textRefusedRun, type RequestRejectionReason, type TextAcceptanceUnknown, type TextRefusedRunHandling } from "../acceptance-recovery/table.js";
import { textStateRecovery } from "../acceptance-recovery/text-state.js";
import type { AcceptanceSteps } from "../acceptance-recovery/use-release.js";
import type { AiRunRecord } from "../ai-results/model.js";
import { useExternalAiConsentStanding } from "../consent/external-ai-standing.js";
import { scheduleAfter, type CancelScheduled } from "../platform/scheduler.js";
import { useKeyedLayoutSubscription } from "../platform/use-keyed-subscription.js";
import { useLatest } from "../platform/use-latest.js";
import { webStorage } from "../platform/web-storage.js";
import { usePageParams } from "../platform/use-page-params.js";
import { createTextClient, isTextAcceptanceRejection, TextAcceptanceRejectedError, TextClientError, type TextAcceptanceRejection, type TextClient, textFeatureAvailability, type TextFeaturePublication, type TextScope } from "./client.js";
import { useGenerationDone } from "../generation-done-hooks.js";
import { textGenerationSignal, textRunGenerating, textRunSubmittedHere } from "./submission.js";

const textRunTargetBrand: unique symbol = Symbol("text-run-target");
export interface TextRunTarget<F extends TextFeatureId = TextFeatureId> {
  readonly client: TextClient<F>;
  readonly runId: string;
  readonly activation: symbol;
  readonly [textRunTargetBrand]: true;
}
export interface TextRunReceipt<F extends TextFeatureId = TextFeatureId> {
  readonly target: TextRunTarget<F>;
  readonly parentRunId: string | null;
}
export const TEXT_RUN_GARDEN_MISMATCH = "園と実行結果が一致しません。";

export type TextRunClosing = Exclude<TextRefusedRunHandling, "return_to_input">;

export function textRunClosing(featureId: TextFeatureId, reason: string): TextRunClosing | null {
  if (reason === "unauthorized" || reason === TEXT_RUN_GARDEN_MISMATCH) return "erase_and_close";
  const handling = textRefusedRun(featureId, reason);
  return handling === "return_to_input" ? null : handling;
}
export type TextSubmissionRejection = TextClientError["code"] | "busy" | "feature_unavailable" | "invalid_parent" | "run_selected" | "storage_unavailable" | "not_ready";
type TextRejectionRetry = "explicit" | "storage_blocked";
export type TextQuotaRejection = {
  readonly kind: "quota_rejected";
  readonly reason: "quota_exceeded";
  readonly retry: TextRejectionRetry;
};
export type TextRequestRejection = {
  readonly kind: "request_rejected";
  readonly reason: RequestRejectionReason;
  readonly retry: TextRejectionRetry;
};
export type TextSuspensionRejection = {
  readonly kind: "suspended_rejected";
  readonly cause: Exclude<TextAcceptanceRejection, "quota_exceeded">;
  readonly retry: TextRejectionRetry;
};
export type TextInputKeepingRejection = TextQuotaRejection | TextSuspensionRejection | TextRequestRejection;
const SUSPENSION_COPY: Readonly<Record<TextSuspensionRejection["cause"], { readonly reason: string; readonly retry: string }>> = {
  feature_suspended: { reason: AI_FEATURE_SUSPENDED_MESSAGE, retry: "再開されてから、もう一度生成してください。" },
  external_ai_consent_required: { reason: EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE, retry: "画面を開き直して許可してから、もう一度生成してください。" },
  ai_key_unavailable: { reason: ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE, retry: "使えるようになってから、もう一度生成してください。" },
  search_cost_stopped: { reason: ORGANIZATION_SEARCH_COST_STOPPED_MESSAGE, retry: "使えるようになってから、もう一度生成してください。" },
};
const GARDEN_STOP_CAUSES: readonly TextAcceptanceRejection[] = ["ai_key_unavailable", "search_cost_stopped"];
const EXTERNAL_AI_CONSENT_CAUSES: readonly TextAcceptanceRejection[] = ["external_ai_consent_required"];
export function textSuspensionMessage(rejection: TextSuspensionRejection): string {
  const { reason, retry } = SUSPENSION_COPY[rejection.cause];
  return `${reason}入力と編集内容は保持しています。${rejection.retry === "explicit" ? retry : "送信情報を消去できないため、再送を止めています。"}`;
}
export type TextSubmissionDelivery = "first" | "confirmation";
export type TextSubmissionTarget = "new_run" | "regeneration";
export type TextSubmissionFailure =
  | TextAcceptanceUnknown
  | Omit<TextQuotaRejection, "retry">
  | Omit<TextSuspensionRejection, "retry">
  | Omit<TextRequestRejection, "retry">
  | { readonly kind: "error"; readonly reason: TextClientError["code"] };
export function classifyTextSubmissionFailure(failure: { readonly reason: TextClientError["code"] | TextAcceptanceRejection; readonly mutationMayHaveCommitted: boolean; readonly delivery: TextSubmissionDelivery; readonly target: TextSubmissionTarget }): TextSubmissionFailure {
  const { reason } = failure;
  const keepsUnknown = failure.delivery === "confirmation";
  if (reason === "unknown" || failure.mutationMayHaveCommitted) return { kind: "acceptance_unknown", situation: keepsUnknown ? "no_answer" : "unasked" };
  if (isTextAcceptanceRejection(reason)) {
    if (keepsUnknown && isReplayRefusal(reason)) return { kind: "acceptance_unknown", situation: reason };
    return reason === "quota_exceeded" ? { kind: "quota_rejected", reason } : { kind: "suspended_rejected", cause: reason };
  }
  const sourceRunMissing = failure.target === "regeneration" && reason === "not_found";
  if (sourceRunMissing || !isRequestRejectionReason(reason)) return { kind: "error", reason };
  if (keepsUnknown) return { kind: "acceptance_unknown", situation: reason };
  return { kind: "request_rejected", reason };
}
type TextSubmitting = { readonly kind: "submitting"; readonly delivery: TextSubmissionDelivery };
const SUBMITTING: TextSubmitting = { kind: "submitting", delivery: "first" };
const CONFIRMING: TextSubmitting = { kind: "submitting", delivery: "confirmation" };
export type TextSubmissionNotice = TextSubmitting | TextInputKeepingRejection;
export type TextSubmissionResult<F extends TextFeatureId = TextFeatureId> =
  | { readonly kind: "accepted"; readonly receipt: TextRunReceipt<F> }
  | TextInputKeepingRejection
  | TextAcceptanceUnknown
  | { readonly kind: "rejected"; readonly reason: TextSubmissionRejection }
  | { readonly kind: "superseded" };
export interface TextSubmissionOptions<F extends TextFeatureId = TextFeatureId> {
  readonly onAccepted?: (receipt: TextRunReceipt<F>) => void;
}
export type TextRunState<F extends TextFeatureId = TextFeatureId> =
  | { readonly kind: "idle"; readonly submission?: TextInputKeepingRejection }
  | TextSubmitting
  | { readonly kind: "loading"; readonly target?: TextRunTarget<F>; readonly justAccepted: boolean }
  | { readonly kind: "ready"; readonly target: TextRunTarget<F>; readonly run: AiRunRecord; readonly submission?: TextSubmissionNotice }
  | { readonly kind: "observation_failed"; readonly target: TextRunTarget<F>; readonly reason: "unavailable" }
  | { readonly kind: "error"; readonly reason: string }
  | TextAcceptanceUnknown;
function createSubmissionSession<F extends TextFeatureId>(client: TextClient<F>) {
  return { client, initialized: false, pendingKey: null as string | null, pendingRequest: null, sending: false, request: null };
}
function createRunTarget<F extends TextFeatureId>(client: TextClient<F>, runId: string): TextRunTarget<F> {
  return Object.freeze({ client, runId, activation: Symbol("text-run"), [textRunTargetBrand]: true as const });
}
export function selectTextRunGarden(state: GardenState, params: URLSearchParams): GardenState {
  const id = params.get("organizationId");
  return params.get("runId") && id ? selectGarden(state, id) : state;
}
type TextGenerationOptions<F extends TextFeatureId> = TextScope<F> & { readonly gardenStop: GardenTextStop | null; readonly onGardenStopped: () => void; readonly onUnauthorized?: () => void; readonly onRunError?: (reason: string) => void };
export function useTextGeneration<F extends TextFeatureId>(options: TextGenerationOptions<F>) {
  const [params, setParams] = usePageParams();
  const latestSetParams = useLatest(setParams);
  const runId = params.get("runId");
  const runOrganizationId = params.get("organizationId");
  const { featureId, organizationId, userId } = options;
  const client = useMemo(() => createTextClient({ featureId, organizationId, userId }), [featureId, organizationId, userId]);
  const clientKey = JSON.stringify([featureId, organizationId, userId]);
  type Selection = { client: TextClient<F>; runId: string | null; organizationId: string | null; target: TextRunTarget<F> | null; confirmed: boolean };
  // 受付不明の再確認には同じキーと同じ本文が必要。本文は個人情報を含み得るため端末へ保存せず、このタブのメモリだけに置く。
  type PendingRequest = { readonly key: string; readonly inputJson: string; readonly parentRunId: string | null; readonly ownerSelection: Selection; readonly originalReady: Extract<TextRunState<F>, { kind: "ready" }> | null; readonly originalOnAccepted: TextSubmissionOptions<F>["onAccepted"] };
  type SubmissionSession = { client: TextClient<F>; initialized: boolean; pendingKey: string | null; pendingRequest: PendingRequest | null; sending: boolean; request: { selection: Selection; controller: AbortController } | null };
  type Observation = { selection: Selection; target: TextRunTarget<F>; controller: AbortController; cancelPoll?: CancelScheduled; phase: "loading" | "ready" | "failed" | "closed" };
  const current = useRef<Selection | null>(null);
  const plannedTransition = useRef<{ from: Selection; target: TextRunTarget<F> } | null>(null);
  const selection = useMemo<Selection>(() => {
    const planned = plannedTransition.current;
    const confirmed = planned !== null && planned.from === current.current && planned.target.client === client && planned.target.runId === runId && runOrganizationId === client.scope.organizationId;
    return { client, runId, organizationId: runOrganizationId, target: runId === null ? null : confirmed ? planned.target : createRunTarget<F>(client, runId), confirmed };
  }, [client, runId, runOrganizationId]);
  current.current = selection;
  const session = useMemo<SubmissionSession>(() => createSubmissionSession(client), [client]);
  const activeSession = useRef(session); activeSession.current = session;
  const observation = useRef<Observation | null>(null);
  const initialRecord = { selection, value: { kind: "idle" } as TextRunState<F> };
  const [record, setRecord] = useState(initialRecord);
  const latest = useRef(record);
  const [publication, setPublication] = useState<Readonly<{ session: typeof session; value: TextFeaturePublication }> | null>(null);
  const knownPublication = publication?.session === session ? publication.value : null;
  const availability = textFeatureAvailability(knownPublication ?? "unpublished", options.gardenStop);
  const receiptKey = JSON.stringify(["text-pending", options.featureId, options.organizationId, options.userId]);
  const unauthorized = useLatest(options.onUnauthorized);
  const runError = useLatest(options.onRunError);
  const gardenStopped = useLatest(options.onGardenStopped);
  const externalAiConsent = useExternalAiConsentStanding();
  const state: TextRunState<F> = record.selection === selection ? record.value : { kind: "loading", justAccepted: selection.confirmed, ...(selection.target === null ? {} : { target: selection.target }) };

  const apply = useCallback((selected: Selection, value: TextRunState<F>) => {
    if (current.current !== selected) return;
    const next = { selection: selected, value };
    latest.current = next; setRecord(next);
    if (value.kind === "error") runError.current?.(value.reason);
  }, [runError]);
  const stopObservation = useCallback(() => {
    const previous = observation.current;
    if (previous !== null) {
      observation.current = null; previous.controller.abort(); previous.cancelPoll?.();
    }
  }, []);
  const observe = useCallback((selected: Selection, justAccepted: boolean) => {
    if (current.current !== selected || selected.target === null) return;
    stopObservation();
    const owner: Observation = { selection: selected, target: selected.target, controller: new AbortController(), phase: "loading" };
    observation.current = owner;
    const isCurrent = () => current.current === selected && observation.current === owner && !owner.controller.signal.aborted;
    apply(selected, { kind: "loading", target: owner.target, justAccepted });
    const load = async () => {
      try {
        const run = await owner.target.client.run(owner.target.runId, owner.controller.signal);
        if (!isCurrent()) return;
        owner.phase = "ready";
        apply(selected, { kind: "ready", target: owner.target, run });
        if (!["succeeded", "failed", "cancelled"].includes(run.status) && run.settlementStatus !== "reconciliation_pending") owner.cancelPoll = scheduleAfter(500, () => { void load(); });
      } catch (error) {
        if (!isCurrent()) return;
        const reason = error instanceof TextClientError ? error.code : "unavailable";
        owner.phase = reason === "unavailable" ? "failed" : "closed";
        apply(selected, reason === "unavailable" ? { kind: "observation_failed", target: owner.target, reason } : { kind: "error", reason });
        if (reason === "unauthorized") unauthorized.current?.();
      }
    };
    void load();
  }, [apply, stopObservation, unauthorized]);

  useKeyedLayoutSubscription(clientKey, (signal) => {
    session.initialized = true;
    try { session.pendingKey = webStorage("session").getItem(receiptKey); } catch { session.pendingKey = "storage-unavailable"; }
    session.sending = session.pendingKey !== null;
    signal.addEventListener("abort", () => { session.initialized = false; session.pendingRequest = null; session.request?.controller.abort(); }, { once: true });
  });

  useKeyedLayoutSubscription(JSON.stringify([clientKey, knownPublication === null ? options.gardenStop : "known"]), (signal) => {
    if (knownPublication !== null) return;
    void client.publication(signal).then((value) => {
      if (activeSession.current === session && !signal.aborted) setPublication({ session, value });
    }).catch((error: unknown) => {
      if (error instanceof TextClientError && error.code === "unauthorized" && activeSession.current === session && !signal.aborted) unauthorized.current?.();
    });
  });

  useKeyedLayoutSubscription(JSON.stringify([clientKey, runId, runOrganizationId]), (signal) => {
    stopObservation();
    if (plannedTransition.current?.from !== selection) plannedTransition.current = null;
    if (session.pendingRequest?.ownerSelection !== selection) session.pendingRequest = null;
    if (session.request !== null && session.request.selection !== selection) {
      const previous = session.request; session.request = null; previous.controller.abort();
    }
    session.sending = session.pendingKey !== null;
    settle(selection, selection.confirmed);
    signal.addEventListener("abort", () => {
      if (observation.current?.selection === selection) stopObservation();
      if (session.request?.selection === selection) session.request.controller.abort();
    }, { once: true });
  });

  function settle(selected: Selection, justAccepted: boolean) {
    if (session.pendingKey !== null && !selected.confirmed) apply(selected, { kind: "acceptance_unknown", situation: session.pendingRequest === null ? "body_lost" : "unasked" });
    else if (selected.runId === null) apply(selected, { kind: "idle" });
    else if (selected.organizationId !== options.organizationId) apply(selected, { kind: "error", reason: TEXT_RUN_GARDEN_MISMATCH });
    else observe(selected, justAccepted);
  }

  function clearSettledRejection(causes: readonly TextAcceptanceRejection[]) {
    const { selection: selected, value } = latest.current;
    if (!("submission" in value) || value.submission?.kind !== "suspended_rejected" || value.submission.retry !== "explicit" || !causes.includes(value.submission.cause)) return;
    const { submission: _resolved, ...rest } = value;
    apply(selected, rest);
  }

  useKeyedLayoutSubscription(String(options.gardenStop), () => {
    if (options.gardenStop === null) clearSettledRejection(GARDEN_STOP_CAUSES);
  });

  useKeyedLayoutSubscription(externalAiConsent, () => {
    if (externalAiConsent === "granted") clearSettledRejection(EXTERNAL_AI_CONSENT_CAUSES);
  });

  const retryObservation = useCallback(() => {
    const owner = observation.current;
    const snapshot = latest.current;
    if (current.current !== selection || owner?.selection !== selection || owner.phase !== "failed" || snapshot.selection !== selection || snapshot.value.kind !== "observation_failed" || snapshot.value.target !== owner.target) return;
    observe(selection, false);
  }, [selection, observe]);

  async function send(input: Readonly<Record<string, unknown>>, regenerate: boolean, sendOptions?: TextSubmissionOptions<F>): Promise<TextSubmissionResult<F>> {
    const isCurrent = () => current.current === selection && activeSession.current === session;
    if (!isCurrent()) return { kind: "superseded" };
    if (!session.initialized || session.sending || session.pendingKey !== null) return { kind: "rejected", reason: "busy" };
    if (availability !== "available") return { kind: "rejected", reason: "feature_unavailable" };
    const snapshot = latest.current;
    const originalReady = snapshot.selection === selection && snapshot.value.kind === "ready" ? snapshot.value : null;
    const run = originalReady?.run ?? null;
    if (regenerate && (run === null || !["succeeded", "failed", "cancelled"].includes(run.status) || run.outcome === null)) return { kind: "rejected", reason: "invalid_parent" };
    if (!regenerate && runId !== null) return { kind: "rejected", reason: "run_selected" };
    if (!regenerate && (snapshot.selection !== selection || snapshot.value.kind !== "idle")) return { kind: "rejected", reason: "not_ready" };
    session.sending = true;
    let inputJson: string;
    try {
      inputJson = JSON.stringify(input);
      const restored: unknown = JSON.parse(inputJson);
      if (typeof restored !== "object" || restored === null || Array.isArray(restored)) throw new TextClientError("invalid");
    } catch { session.sending = false; return { kind: "rejected", reason: "invalid" }; }
    const key = crypto.randomUUID(); session.pendingKey = key;
    try { webStorage("session").setItem(receiptKey, key); } catch {
      session.pendingKey = null; session.sending = false;
      return { kind: "rejected", reason: "storage_unavailable" };
    }
    apply(selection, originalReady === null ? SUBMITTING : { ...originalReady, submission: SUBMITTING });
    return deliverIdempotently({ key, inputJson, parentRunId: regenerate ? run?.runId ?? null : null, ownerSelection: selection, originalReady, originalOnAccepted: sendOptions?.onAccepted }, "first");
  }

  async function deliverIdempotently(pending: PendingRequest, delivery: TextSubmissionDelivery, sendOptions?: TextSubmissionOptions<F>): Promise<TextSubmissionResult<F>> {
    const isCurrent = () => current.current === selection && activeSession.current === session && pending.ownerSelection === selection;
    const { key, inputJson, parentRunId, originalReady } = pending;
    const controller = new AbortController();
    const request = { selection, controller };
    retainForReconfirmationBeforePost();
    try { return await receive(); }
    finally { if (session.request === request) session.request = null; }
    function retainForReconfirmationBeforePost() {
      session.request = request; session.pendingRequest = pending;
    }
    function settleRejectedSubmission(rejectionFor: (retry: TextRejectionRetry) => TextInputKeepingRejection): TextInputKeepingRejection {
      let retry: TextRejectionRetry = "storage_blocked";
      try {
        webStorage("session").removeItem(receiptKey);
        session.pendingKey = null; session.pendingRequest = null; session.sending = false; retry = "explicit";
      } catch { /* 残存キーがある間は次のPOSTを閉じる。 */ }
      session.request = null;
      const rejection = rejectionFor(retry);
      apply(selection, originalReady === null ? { kind: "idle", submission: rejection } : { ...originalReady, submission: rejection });
      return rejection;
    }
    async function receive(): Promise<TextSubmissionResult<F>> {
      let id: string;
      try {
        id = await client.submit(JSON.parse(inputJson) as Record<string, unknown>, key, parentRunId ?? undefined, controller.signal);
      } catch (error) {
        if (!isCurrent() || controller.signal.aborted) return { kind: "superseded" };
        const reason = error instanceof TextAcceptanceRejectedError ? error.reason : error instanceof TextClientError ? error.code : "unavailable";
        const failure = classifyTextSubmissionFailure({ reason, mutationMayHaveCommitted: error instanceof TextClientError && error.mutationMayHaveCommitted, delivery, target: parentRunId === null ? "new_run" : "regeneration" });
        if (failure.kind === "suspended_rejected" && GARDEN_STOP_CAUSES.includes(failure.cause)) gardenStopped.current();
        if (failure.kind !== "acceptance_unknown" && failure.kind !== "error") return settleRejectedSubmission((retry) => ({ ...failure, retry }));
        session.request = null;
        apply(selection, failure);
        if (reason === "unauthorized") unauthorized.current?.();
        if (failure.kind === "acceptance_unknown") return failure;
        try { webStorage("session").removeItem(receiptKey); session.pendingKey = null; session.pendingRequest = null; session.sending = false; } catch { /* 残存キーがある間は次のPOSTを閉じる。 */ }
        return { kind: "rejected", reason: failure.reason };
      }
      if (!isCurrent() || controller.signal.aborted) return { kind: "superseded" };
      session.request = null;
      const target = createRunTarget<F>(client, id);
      const receipt: TextRunReceipt<F> = Object.freeze({ target, parentRunId });
      plannedTransition.current = { from: selection, target };
      session.pendingRequest = null;
      try { webStorage("session").removeItem(receiptKey); session.pendingKey = null; } catch { /* 確認済み受付は維持し、残存キーで新しいPOSTだけを閉じる。 */ }
      try { (sendOptions?.onAccepted ?? pending.originalOnAccepted)?.(receipt); } catch { /* consumerの例外で確認済み受付をunknownへ変えない。 */ }
      if (!isCurrent()) return { kind: "superseded" };
      try {
        latestSetParams.current((previous) => { const next = new URLSearchParams(previous); next.set("runId", id); next.set("organizationId", options.organizationId); return next; }, { scroll: "keep" });
      } catch {
        apply(selection, { kind: "error", reason: "受付済みの結果を表示できませんでした。" });
      }
      return { kind: "accepted", receipt };
    }
  }

  async function confirmUnknown(sendOptions?: TextSubmissionOptions<F>): Promise<TextSubmissionResult<F>> {
    if (current.current !== selection || activeSession.current !== session) return { kind: "superseded" };
    const pending = session.pendingRequest;
    if (!session.initialized || session.request !== null || pending === null || pending.ownerSelection !== selection || session.pendingKey !== pending.key) return { kind: "rejected", reason: "busy" };
    session.sending = true;
    apply(selection, pending.originalReady === null ? CONFIRMING : { ...pending.originalReady, submission: CONFIRMING });
    return deliverIdempotently(pending, "confirmation", sendOptions);
  }

  function discardUnknown(): boolean {
    if (current.current !== selection || activeSession.current !== session || session.request !== null || session.pendingKey === null) return false;
    try { webStorage("session").removeItem(receiptKey); } catch { return false; }
    const originalReady = session.pendingRequest?.originalReady ?? null;
    session.pendingKey = null; session.pendingRequest = null; session.sending = false;
    if (originalReady === null) settle(selection, false);
    else apply(selection, { kind: "ready", target: originalReady.target, run: originalReady.run });
    return true;
  }
  const runSucceededHere = useGenerationDone(textGenerationSignal(state), selection.confirmed ? selection.runId : null);
  function startOver() {
    if (runId === null) settle(selection, false);
    else latestSetParams.current((previous) => { const next = new URLSearchParams(previous); next.delete("runId"); return next; }, { scroll: "top" });
  }
  const steps: AcceptanceSteps<TextSubmissionOptions<F>, TextSubmissionResult<F>> = { confirmUnknown, discardUnknown, startOver };
  return { client, state, runId, availability, available: availability === "available",
    generating: textRunGenerating(state),
    submittedHere: textRunSubmittedHere(state),
    runSucceededHere,
    busy: session.sending || session.pendingKey !== null || state.kind === "acceptance_unknown" || state.kind === "loading" || textRunGenerating(state),
    submit: (input: Readonly<Record<string, unknown>>, sendOptions?: TextSubmissionOptions<F>) => send(input, false, sendOptions),
    regenerate: (input: Readonly<Record<string, unknown>>, sendOptions?: TextSubmissionOptions<F>) => send(input, true, sendOptions), retryObservation,
    recovery: textStateRecovery(featureId, state), ...steps };
}
