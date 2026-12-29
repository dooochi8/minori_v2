import type { TextDraftByFeature, TextFieldFeatureId } from "@minori/contracts";
import { useCallback, useRef, useState } from "react";
import { useLocation } from "react-router";

import { useHandlerState } from "../platform/use-handler-state.js";
import { useIsMounted } from "../platform/use-is-mounted.js";
import { useLatest } from "../platform/use-latest.js";
import { useUnmount } from "../platform/use-unmount.js";
import {
  atSubmissionOrigin,
  reconcileTextDraftHandoff,
  reduceTextDraftHandoff,
  textHandoffPlansPush,
  type TextDraftHandoff,
  type TextDraftHandoffEvent,
} from "./draft-handoff.js";
import type { TextRunReceipt, TextSubmissionResult, useTextGeneration } from "./hooks.js";
import type { TextRunLocation } from "./navigation.js";

type TextGeneration<F extends TextFieldFeatureId> = ReturnType<typeof useTextGeneration<F>>;

export interface TextDraftSubmission<F extends TextFieldFeatureId> {
  readonly input: object;
  readonly draft: Readonly<TextDraftByFeature[F]> | null;
  readonly onAccepted: (runId: string) => void;
}

export function useTextDraftSubmission<F extends TextFieldFeatureId>(generation: TextGeneration<F>, isEditorOperating: () => boolean) {
  const location = useLocation();
  const { client } = generation;
  const selection = { client, runId: generation.runId, pathname: location.pathname };
  const liveSelection = useLatest(selection);
  const isMounted = useIsMounted();
  const recovering = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const handoffState = useHandlerState<TextDraftHandoff<F>>({ kind: "idle" });
  const { latest: handoffRef, set: setHandoff } = handoffState;
  const publish = useCallback((event: TextDraftHandoffEvent<F>) => {
    const next = reduceTextDraftHandoff(handoffRef.current, event);
    setHandoff(next);
    return next;
  }, [handoffRef, setHandoff]);

  const handoff = reconcileTextDraftHandoff(handoffState.value, selection, generation.state);
  if (handoff !== handoffState.value) {
    handoffState.adjustDuringRender(handoff);
    if (handoffState.value.kind === "pending") {
      setRecoveryOpen(false);
      setError(null);
    }
  }
  const isPlannedRunPush = useCallback((current: TextRunLocation, next: TextRunLocation) => (
    textHandoffPlansPush(handoffRef.current, client, current, next)
  ), [client, handoffRef]);
  useUnmount(() => { publish({ type: "reset" }); });

  function finish(attempt: symbol, result: TextSubmissionResult<F>) {
    const pending = handoffRef.current;
    if (!isMounted() || pending.kind !== "pending" || pending.attempt !== attempt) return;
    if (!atSubmissionOrigin(pending.source, liveSelection.current)) {
      publish({ type: "reset" });
      return;
    }
    publish({ type: "finished", attempt, result });
    if (result.kind === "rejected" && result.reason === "storage_unavailable") {
      setError("送信の準備を保存できませんでした。ブラウザの保存設定を確認してから、生成ボタンを押してください。編集内容は保持しています。");
    }
  }

  return {
    handoff,
    pending: handoff.kind === "pending",
    canConfirmUnknown: handoff.kind === "pending" && handoff.activity === "unknown",
    error,
    recoveryOpen,
    isPlannedRunPush,
    latestHandoff: () => handoffRef.current,

    async send({ input, draft, onAccepted }: TextDraftSubmission<F>) {
      setError(null);
      const attempt = Symbol("text-generation");
      const begun = publish({ type: "begin", attempt, value: draft, source: { ...selection, search: location.search } });
      if (begun.kind !== "pending" || begun.attempt !== attempt) return;
      const options = { onAccepted: (receipt: TextRunReceipt<F>) => {
        if (!isMounted() || !atSubmissionOrigin(begun.source, liveSelection.current)) return;
        onAccepted(receipt.target.runId);
        publish({ type: "accepted", attempt, receipt });
      } };
      finish(attempt, await (generation.runId === null ? generation.submit({ ...input }, options) : generation.regenerate({ ...input }, options)));
    },

    async confirmUnknown() {
      const pending = handoffRef.current;
      if (recovering.current || generation.unknownRecovery !== "confirm" || pending.kind !== "pending" || pending.activity !== "unknown" || isEditorOperating()) return;
      recovering.current = true;
      try {
        const confirming = publish({ type: "confirm", attempt: pending.attempt });
        if (confirming.kind !== "pending" || confirming.activity !== "confirming") return;
        setError(null);
        finish(pending.attempt, await generation.confirmUnknown());
      } finally {
        recovering.current = false;
      }
    },

    openRecovery() {
      if (!recovering.current && !isEditorOperating()) setRecoveryOpen(true);
    },

    closeRecovery() {
      setRecoveryOpen(false);
    },

    discardUnknown() {
      if (recovering.current || generation.unknownRecovery !== "discard" || isEditorOperating()) return;
      if (generation.discardUnknown()) {
        publish({ type: "reset" });
        setRecoveryOpen(false);
        setError(null);
      } else {
        setError("受付不明の情報を解除できませんでした。ブラウザの保存設定を確認してください。解除前の状態を保持しています。");
      }
    },

    releaseSavedDraft() {
      publish({ type: "reset" });
    },

    reset() {
      publish({ type: "reset" });
      setError(null);
      setRecoveryOpen(false);
      recovering.current = false;
    },
  };
}
