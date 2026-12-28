import { useCallback, useMemo, useRef, useState } from "react";
import { useHandlerState } from "../platform/use-handler-state.js";
import { useIsMounted } from "../platform/use-is-mounted.js";
import { useLatest } from "../platform/use-latest.js";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useUnmount } from "../platform/use-unmount.js";
import { useLocation } from "react-router";

import { TEXT_FIELD_LABELS, TEXT_SINGLE_LINE_INPUT_FIELDS, parseSeisakuInput, seisakuInputToWire, SEISAKU_OUTPUT_FIELDS, type SeisakuInputField, type SeisakuOutputField } from "@minori/contracts";

import { ComposeLeaveDialog } from "../compose-leave-guard";
import { textUnavailableCopy } from "../text-generation/copy";
import { CopyLabel } from "../copy-label.js";
import { GardenGenerationBlock } from "../generation-block/garden-block";
import { GardenSelector } from "../garden-selector";
import { ComposePrivacyCheck } from "../compose-privacy-check";
import type { ComposeScreenField } from "../compose-check";
import { useComposeCheckFocus } from "../compose-check-focus";
import { gardenFeatureStop, selectedGarden, type GardenRecheck, type GardenState } from "../garden-model";
import { GenerationProgress } from "../generation-progress.js";
import { GenerationDoneMark } from "../generation-done-mark.js";
import { createSeisakuCopyController } from "./model";
import { textSuspensionMessage, useTextGeneration, type TextRunReceipt, type TextSubmissionResult } from "../text-generation/hooks";
import { TextRequestRejectionRegion } from "../text-generation/request-rejection";
import { PersistentTextEditor, useTextEditorTarget, type TextEditorState, type TextEditorTarget } from "../shared-form/persistent-editor";
import { useGeneratedMaterials } from "../shared-form/generated-materials";
import { createSeisakuEditor, editSeisakuField, seisakuDraftError, seisakuAccessDenied, seisakuAccessDeniedReason, seisakuAwaitsPlannedPush, seisakuRunView, reconcileSeisakuHandoff, reduceSeisakuHandoff, seisakuHandoffSeed, seisakuPlannedRunPush, type SeisakuHandoff, type SeisakuHandoffEvent } from "./generation-model";
import { SeisakuRecoveryDialog, seisakuLeaveDialogCopy, useSeisakuNavigationGuard } from "./navigation-guard";
import { createSeisakuCheckState, reduceSeisakuCheck } from "./phases";

const SEISAKU_FIELD_IDS: Readonly<Record<ComposeScreenField<SeisakuInputField>, string>> = {
  source_materials: "seisaku-source-materials",
  target_age: "seisaku-target-age",
  season: "seisaku-season",
};


type CopyState =
  | Readonly<{ field: SeisakuOutputField; kind: "success" }>
  | Readonly<{ field: SeisakuOutputField; kind: "empty" | "unsupported" | "failed" }>;

function copyStateMessage(state: CopyState | null): string | null {
  if (state === null) return null;
  const label = TEXT_FIELD_LABELS.seisaku[state.field];
  if (state.kind === "success") return `${label}をコピーしました。`;
  if (state.kind === "empty") return `${label}にコピーする内容がありません。`;
  if (state.kind === "unsupported") return "このブラウザではコピー機能を利用できません。内容を選択してコピーしてください。";
  return "コピーできませんでした。ブラウザの権限を確認してください。";
}

export function SeisakuComposeForm({
  gardenState,
  userId,
  onUnauthorized,
  onSelectGarden,
  onRefreshGardens,
  onRecheckGardens,
}: {
  readonly gardenState: Extract<GardenState, { readonly kind: "ready" }>;
  readonly userId: string;
  readonly onUnauthorized: () => void;
  readonly onSelectGarden: (gardenId: string) => void;
  readonly onRefreshGardens: () => void;
  readonly onRecheckGardens: () => Promise<GardenRecheck>;
}) {
  const [sourceMaterials, setSourceMaterials] = useState("");
  const [targetAge, setTargetAge] = useState("");
  const [season, setSeason] = useState("");
  const [editor, setEditor] = useState(createSeisakuEditor);
  const draft = editor.draft;
  const generation = useTextGeneration({ featureId: "seisaku", organizationId: gardenState.selectedGardenId, gardenStop: gardenFeatureStop(selectedGarden(gardenState), "seisaku"), onGardenStopped: onRecheckGardens, userId, onUnauthorized, requestRejection: "keep_input",
    onRunError: (reason) => { if (seisakuAccessDeniedReason(reason)) discardForAccessDenied(); } });
  const view = useMemo(() => seisakuRunView(generation.state), [generation.state]);
  const accessDenied = seisakuAccessDenied(generation.state);
  const hideContent = accessDenied;
  const location = useLocation();
  const handoffState = useHandlerState<SeisakuHandoff>({ kind: "idle" });
  const { latest: handoffRef, set: setHandoff } = handoffState;
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [discardRecoveryOpen, setDiscardRecoveryOpen] = useState(false);
  const publishHandoff = useCallback((event: SeisakuHandoffEvent) => {
    const next = reduceSeisakuHandoff(handoffRef.current, event);
    setHandoff(next);
    return next;
  }, [handoffRef, setHandoff]);
  const handoff = reconcileSeisakuHandoff(handoffState.value, { client: generation.client, runId: generation.runId, pathname: location.pathname, state: generation.state });
  if (handoff !== handoffState.value) {
    handoffState.adjustDuringRender(handoff);
    if (handoffState.value.kind === "pending") {
      setDiscardRecoveryOpen(false);
      setSubmissionError(null);
    }
  }
  const launching = handoff.kind === "pending";
  const recoveryLock = useRef(false);
  const liveSelection = useLatest({ client: generation.client, runId: generation.runId, pathname: location.pathname });
  const isMounted = useIsMounted();
  const [editorArtifact, setEditorArtifact] = useState<{ runId: string; artifactId: string } | null>(null);
  const [draftError, setDraftError] = useState<SeisakuOutputField | null>(null);
  const observedReference = view.kind === "draft" && generation.state.kind === "ready" ? generation.state.run.result?.reference : undefined;
  const rememberedArtifact = view.kind === "draft" && observedReference && editorArtifact?.runId !== view.runId
    ? { runId: view.runId, artifactId: observedReference } : editorArtifact;
  if (rememberedArtifact !== editorArtifact) setEditorArtifact(rememberedArtifact);
  const artifactId = !hideContent && rememberedArtifact?.runId === generation.runId ? rememberedArtifact.artifactId : null;
  const target = useTextEditorTarget(generation.client, artifactId);
  const activeTarget = useLatest(target);
  const currentEditor = useRef<TextEditorState<"seisaku"> | null>(null);
  const [savedEditor, setSavedEditor] = useState<TextEditorState<"seisaku"> | null>(null);
  const [unsavedEditorTarget, setUnsavedEditorTarget] = useState<TextEditorTarget<"seisaku"> | null>(null);
  const initialDraft = useMemo(() => seisakuHandoffSeed(handoff, generation.state, target), [handoff, generation.state, target]);
  const editorReady = savedEditor?.target === target && savedEditor?.kind === "ready";
  const editorIdle = editorReady && savedEditor.operation === null;
  const editorOperating = editorReady && savedEditor.operation !== null;
  const editorDirty = target !== null && unsavedEditorTarget === target;
  const materials = useGeneratedMaterials({ sourceMaterials, targetAge, season });
  const savedDraftRunId = target !== null && editorIdle && !editorDirty ? generation.runId : null;
  function editorChanged(state: TextEditorState<"seisaku">) {
    if (state.target !== target) return;
    currentEditor.current = state;
    setSavedEditor(state);
    if (state.kind === "ready") setUnsavedEditorTarget(state.dirty ? state.target : null);
    else if (state.kind === "loading") setUnsavedEditorTarget(null);
    const kept = handoffRef.current;
    if (state.kind === "ready" && !state.dirty && state.operation === null && kept.kind === "accepted"
      && generation.state.kind === "ready" && generation.state.target === kept.receipt.target
      && generation.state.run.result?.reference === state.target.artifactId) {
      publishHandoff({ type: "reset" });
    }
  }
  const [copyState, setCopyState] = useState<CopyState | null>(null);
  const [check, setCheck] = useState(createSeisakuCheckState);
  const { privacyTitleRef, confirmedTitleRef, backToInput } = useComposeCheckFocus(check, {
    fieldIds: SEISAKU_FIELD_IDS,
    firstField: "source_materials",
    back: () => setCheck((current) => reduceSeisakuCheck(current, { type: "back" })),
  });
  const copyControllerRef = useRef<ReturnType<typeof createSeisakuCopyController> | null>(null);
  function isNavigationLocked() {
    const current = currentEditor.current;
    return current?.target === activeTarget.current && current?.kind === "ready" && current.operation !== null;
  }
  const isPlannedRunPush = useCallback((current: { pathname: string; search: string }, next: { pathname: string; search: string }) => (
    seisakuAwaitsPlannedPush(handoffRef.current) && seisakuPlannedRunPush(handoffRef.current, generation.client, current, next)
  ), [generation.client, handoffRef]);
  function discardGeneration() {
    publishHandoff({ type: "reset" });
    copyControllerRef.current?.invalidate();
    setSourceMaterials("");
    setTargetAge("");
    setSeason("");
    setEditor(createSeisakuEditor());
    setSubmissionError(null);
    setDiscardRecoveryOpen(false);
    recoveryLock.current = false;
    currentEditor.current = null;
    setSavedEditor(null);
    setUnsavedEditorTarget(null);
    setEditorArtifact(null);
    setDraftError(null);
    setCopyState(null);
    setCheck(createSeisakuCheckState());
  }
  const navigation = useSeisakuNavigationGuard({
    hasUnsavedWork: !hideContent && (editorDirty || launching || materials.differFromSavedDraft(savedDraftRunId)
      || (generation.runId === null && editor.edited) || (!editorReady && handoff.kind === "accepted" && handoff.value !== null && handoff.receipt.target.runId === generation.runId)),
    selectedGardenId: gardenState.selectedGardenId,
    onSelectGarden,
    isNavigationLocked,
    isPlannedRunPush,
    onDiscard: discardGeneration,
  });

  useUnmount(() => {
    publishHandoff({ type: "reset" });
    copyControllerRef.current?.invalidate();
  });

  function discardForAccessDenied() {
    copyControllerRef.current?.invalidate();
    setSourceMaterials("");
    setTargetAge("");
    setSeason("");
    setEditor(createSeisakuEditor());
    publishHandoff({ type: "reset" });
    setSubmissionError(null);
    currentEditor.current = null;
    setSavedEditor(null);
    setUnsavedEditorTarget(null);
    setEditorArtifact(null);
    setCopyState(null);
    setCheck(createSeisakuCheckState());
  }

  useKeyedSubscription(hideContent ? "hidden" : "shown", () => {
    if (hideContent) copyControllerRef.current?.invalidate();
  });

  const canGenerate = generation.available && check.phase === "confirmed" && !generation.busy && !launching
    && (generation.state.kind === "idle" || (generation.state.kind === "ready" && view.kind !== "error" && view.kind !== "unknown"
      && ["succeeded", "failed", "cancelled"].includes(generation.state.run.status) && generation.state.run.outcome !== null))
    && (view.kind !== "draft" || editorIdle);

  async function generate() {
    const current = currentEditor.current;
    if (!canGenerate || handoffRef.current.kind === "pending" || (view.kind === "draft"
      && (current?.target !== target || current?.kind !== "ready" || current.operation !== null))) return;
    const parsed = parseSeisakuInput({ source_materials: sourceMaterials, target_age: targetAge, season });
    if (parsed.kind !== "accepted") {
      setCheck((current) => reduceSeisakuCheck(reduceSeisakuCheck(current, { type: "edit" }), { type: "continue", draft: { sourceMaterials, targetAge, season } }));
      return;
    }
    const input = { ...seisakuInputToWire(parsed.value) };
    const kept = handoffRef.current;
    const inherited = current?.target === target && current?.kind === "ready" && current.operation === null ? current.value
      : kept.kind === "accepted" && generation.state.kind === "ready" && generation.state.target === kept.receipt.target ? kept.value
      : generation.runId === null && editor.edited ? draft : null;
    const invalidField = inherited === null ? null : seisakuDraftError(inherited);
    if (invalidField !== null) {
      setDraftError(invalidField);
      document.getElementById(`seisaku-${invalidField}`)?.focus();
      return;
    }
    setDraftError(null);
    setSubmissionError(null);
    const attempt = Symbol("seisaku-generation");
    const begun = publishHandoff({ type: "begin", attempt, value: inherited,
      source: { client: generation.client, runId: generation.runId, pathname: location.pathname, search: location.search } });
    if (begun.kind !== "pending" || begun.attempt !== attempt) return;
    const options = { onAccepted: (receipt: TextRunReceipt<"seisaku">) => {
      const live = liveSelection.current;
      if (!isMounted() || live.client !== begun.source.client || live.runId !== begun.source.runId || live.pathname !== begun.source.pathname) return;
      materials.recordGeneratedFrom(receipt.target.runId, { sourceMaterials, targetAge, season });
      publishHandoff({ type: "accepted", attempt, receipt });
    } };
    const result = generation.runId === null ? await generation.submit(input, options) : await generation.regenerate(input, options);
    finishSubmission(attempt, result);
  }

  function finishSubmission(attempt: symbol, result: TextSubmissionResult<"seisaku">) {
    if (!isMounted() || handoffRef.current.kind !== "pending" || handoffRef.current.attempt !== attempt) return;
    const pending = handoffRef.current;
    const live = liveSelection.current;
    if (live.client !== pending.source.client || live.runId !== pending.source.runId || live.pathname !== pending.source.pathname) {
      publishHandoff({ type: "reset" });
      return;
    }
    publishHandoff({ type: "finished", attempt, result });
    if (result.kind === "rejected" && result.reason === "storage_unavailable") {
      setSubmissionError("送信の準備を保存できませんでした。ブラウザの保存設定を確認してから、生成ボタンを押してください。編集内容は保持しています。");
    }
  }

  async function confirmUnknown() {
    const pending = handoffRef.current;
    if (recoveryLock.current || generation.unknownRecovery !== "confirm" || pending.kind !== "pending" || pending.activity !== "unknown" || isNavigationLocked()) return;
    recoveryLock.current = true;
    try {
      const confirming = publishHandoff({ type: "confirm", attempt: pending.attempt });
      if (confirming.kind !== "pending" || confirming.activity !== "confirming") return;
      setSubmissionError(null);
      finishSubmission(pending.attempt, await generation.confirmUnknown());
    } finally {
      recoveryLock.current = false;
    }
  }

  function discardUnknown() {
    if (recoveryLock.current || generation.unknownRecovery !== "discard" || isNavigationLocked()) return;
    recoveryLock.current = true;
    try {
      if (generation.discardUnknown()) {
        publishHandoff({ type: "reset" });
        setDiscardRecoveryOpen(false);
        setSubmissionError(null);
      } else {
        setSubmissionError("受付不明の情報を解除できませんでした。ブラウザの保存設定を確認してください。解除前の状態を保持しています。");
      }
    } finally {
      recoveryLock.current = false;
    }
  }

  const submission = generation.state.kind === "idle" || generation.state.kind === "ready" ? generation.state.submission : undefined;

  function editInput(apply: () => void) {
    apply();
    setCheck((current) => reduceSeisakuCheck(current, { type: "edit" }));
  }

  async function copyField(field: SeisakuOutputField) {
    setCopyState(null);
    const copyController = copyControllerRef.current ?? (copyControllerRef.current = createSeisakuCopyController());
    const writer = typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function"
      ? (text: string) => navigator.clipboard.writeText(text)
      : undefined;
    const request = copyController.copy(draft[field], writer);
    const outcome = await request.promise;
    if (!copyController.isCurrent(request.attempt)) return;
    setCopyState({ field, kind: outcome.kind });
  }

  function updateDraft(field: SeisakuOutputField, value: string) {
    const copyController = copyControllerRef.current ?? (copyControllerRef.current = createSeisakuCopyController());
    copyController.invalidate();
    setCopyState(null);
    setDraftError(null);
    setEditor((current) => editSeisakuField(current, field, value));
  }

  if (hideContent) {
    return (
      <>
        <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />
        <p className="form-message form-message--error" role={accessDenied ? "alert" : "status"}>{view.message}</p>
      </>
    );
  }

  return (
    <>
      <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />
      <GardenGenerationBlock gardenState={gardenState} featureId="seisaku" onRecheck={onRecheckGardens} />
      <form className="compose-form compose-layout" onSubmit={(event) => { event.preventDefault(); void generate(); }} noValidate>
        <section className="compose-card" aria-labelledby="seisaku-input-title">
          <div className="compose-card__heading">
            <div>
              <h2 id="seisaku-input-title">製作の材料を入力</h2>
            </div>
            <span className="compose-badge">下書き</span>
          </div>

          <label className="compose-field" htmlFor={SEISAKU_FIELD_IDS.source_materials}>
            <span>素材 <small>必須</small></span>
            <em>園にある材料だけを書きます。</em>
            <textarea
              id={SEISAKU_FIELD_IDS.source_materials}
              disabled={generation.busy}
              value={sourceMaterials}
              onChange={(event) => editInput(() => setSourceMaterials(event.currentTarget.value))}
              placeholder="例：落ち葉、画用紙、のり"
              required
              spellCheck="false"
            />
          </label>

          <div className="compose-options">
            <label className="compose-field" htmlFor={SEISAKU_FIELD_IDS.target_age}>
              <span>対象年齢 <small>必須</small></span>
              <em>レシピはこの年齢の前提を守ります。</em>
              <input
                id={SEISAKU_FIELD_IDS.target_age}
                type="text"
                disabled={generation.busy}
                value={targetAge}
                onChange={(event) => editInput(() => setTargetAge(event.currentTarget.value))}
                placeholder="例：3〜4歳"
                required
                spellCheck="false"
              />
            </label>
            <label className="compose-field" htmlFor={SEISAKU_FIELD_IDS.season}>
              <span>季節 <small>必須</small></span>
              <em>実施する季節を書きます。</em>
              <input
                id={SEISAKU_FIELD_IDS.season}
                type="text"
                disabled={generation.busy}
                value={season}
                onChange={(event) => editInput(() => setSeason(event.currentTarget.value))}
                placeholder="例：秋"
                required
                spellCheck="false"
              />
            </label>
          </div>

          <p className="compose-privacy" id="seisaku-privacy-note">
            生成ボタンを押すと入力内容を送信します。生成後の下書きは自動保存します。生成前の編集と未保存の変更は、画面移動・園切替の前に確認してください。個人情報は必要最小限にしてください。
          </p>
          {check.error !== null ? <p className="form-message form-message--error" role="alert">{check.error.message}</p> : null}
          {check.phase === "input" ? (
            <div className="compose-check-actions">
              <button
                className="compose-secondary form-primary-button"
                type="button"
                onClick={() => setCheck((current) => reduceSeisakuCheck(current, {
                  type: "continue",
                  draft: { sourceMaterials, targetAge, season },
                }))}
              >
                確認へ進む
              </button>
            </div>
          ) : null}
        </section>

        {check.phase === "privacy" ? (
          <ComposePrivacyCheck
            screen="seisaku"
            notice={{ text: "入力に不要な個人情報が含まれていないか確認してください。確認後、生成ボタンを押すと入力した素材・対象年齢・季節を送信します。", whenHintsFound: "keep" }}
            inputs={[sourceMaterials, targetAge, season]}
            onConfirm={() => setCheck((current) => reduceSeisakuCheck(current, { type: "confirm" }))}
            titleRef={privacyTitleRef}
            onBack={backToInput}
          />
        ) : null}

        {check.phase === "confirmed" ? (
          <section className="compose-card" role="status" aria-labelledby="seisaku-confirmed-title">
            <h2 ref={confirmedTitleRef} tabIndex={-1} id="seisaku-confirmed-title">入力を確認しました</h2>
            <p className="compose-privacy">{generation.availability === "available" ? "生成ボタンから下書きを作れます。内容の確認や修正は人が行います。" : textUnavailableCopy(generation.availability).blocked}</p>
            <button className="compose-copy" type="button" disabled={generation.busy} onClick={backToInput}>
              入力に戻る
            </button>
          </section>
        ) : null}

        <div className="compose-layout__result" data-busy={generation.busy || undefined}>
          {generation.generating ? <GenerationProgress label="下書きを作っています" /> : null}
          {view.kind !== "idle" ? (
            <section className={`compose-source compose-source--notice${view.kind === "error" || view.kind === "failed" ? " compose-source--error" : ""}`} aria-labelledby="seisaku-result-title" aria-busy={generation.busy}>
              <h2 id="seisaku-result-title">生成結果<GenerationDoneMark shown={view.kind === "draft" && generation.runSucceededHere} /></h2>
              <p role={view.kind === "error" || view.kind === "failed" ? "alert" : "status"}>{view.message}</p>
              {generation.state.kind === "acceptance_unknown" ? <>
                {generation.unknownRecovery === "confirm" ? <button className="compose-secondary" type="button" disabled={handoff.kind !== "pending" || handoff.activity !== "unknown" || editorOperating} onClick={() => { void confirmUnknown(); }}>受付状況を確認</button> : null}
                {generation.unknownRecovery === "discard" ? <><p>前回の送信本文がこの画面に残っていないため、受付状況を確認できません。</p><button className="compose-secondary" type="button" disabled={editorOperating} onClick={() => { if (!recoveryLock.current && !isNavigationLocked()) setDiscardRecoveryOpen(true); }}>受付不明を解除</button></> : null}
              </> : null}
              {view.kind === "observation_failed" ? <button className="compose-secondary" type="button" onClick={generation.retryObservation}>実行状況を再確認</button> : null}
              {view.kind === "draft" ? (
                <>
                  {view.settlementPending ? <p className="compose-source__warning">生成結果は取得済みです。利用分の精算は確認中です。</p> : null}
                  {initialDraft ? <p className="compose-source__note">編集内容を引き継いで下書きを開きます。保存済みの下書きがある場合は、その内容を優先します。</p> : null}
                  <details>
                    <summary>AIが生成した原文（9項目）</summary>
                    {SEISAKU_OUTPUT_FIELDS.map((field) => (
                      <div key={field}>
                        <h3>{TEXT_FIELD_LABELS.seisaku[field]}</h3>
                        <pre>{view.draft[field]}</pre>
                      </div>
                    ))}
                  </details>
                </>
              ) : null}
            </section>
          ) : null}
          <TextRequestRejectionRegion submission={submission} />

          {target !== null ? (
            <fieldset className="text-draft-editor-frame" disabled={generation.busy || launching}>
              <PersistentTextEditor target={target} {...(initialDraft === undefined ? {} : { initialDraft })} onChange={editorChanged} copyFields={SEISAKU_OUTPUT_FIELDS} onUnauthorized={onUnauthorized} />
            </fieldset>
          ) : null}
        </div>

        {target === null && generation.runId === null ? (
        <section className="compose-card" aria-labelledby="seisaku-edit-title">
          <div className="compose-card__heading">
            <div>
              <h2 id="seisaku-edit-title">レシピを編集</h2>
            </div>
            <span className="compose-badge">下書き</span>
          </div>

          {SEISAKU_OUTPUT_FIELDS.map((field) => (
            <div className="compose-edit-field" key={field}>
              <div className="compose-field__label">
                <label htmlFor={`seisaku-${field}`}>{TEXT_FIELD_LABELS.seisaku[field]}</label>
                <button className="compose-copy" type="button" onClick={() => void copyField(field)}>
                  <CopyLabel copied={copyState?.kind === "success" && copyState.field === field}>{TEXT_FIELD_LABELS.seisaku[field]}をコピー</CopyLabel>
                </button>
              </div>
              {TEXT_SINGLE_LINE_INPUT_FIELDS.seisaku.includes(field) ? (
                <input
                  id={`seisaku-${field}`}
                  type="text"
                  value={draft[field]}
                  disabled={generation.busy || launching}
                  aria-invalid={draftError === field}
                  onChange={(event) => updateDraft(field, event.currentTarget.value)}
                  placeholder={`${TEXT_FIELD_LABELS.seisaku[field]}を入力`}
                />
              ) : (
                <textarea
                  id={`seisaku-${field}`}
                  value={draft[field]}
                  disabled={generation.busy || launching}
                  aria-invalid={draftError === field}
                  onChange={(event) => updateDraft(field, event.currentTarget.value)}
                  placeholder={`${TEXT_FIELD_LABELS.seisaku[field]}を入力`}
                  spellCheck="false"
                />
              )}
            </div>
          ))}

          {draftError !== null ? <p className="form-message form-message--error" role="alert">{TEXT_FIELD_LABELS.seisaku[draftError]}は4096文字以内で入力してください。編集内容は保持しています。</p> : null}
          <p className="compose-privacy">生成前の編集は、生成した下書きへ引き継ぎます。まだ自動保存されていません。</p>
          {copyState ? <p className="compose-copy-status" role="status" aria-live="polite">{copyStateMessage(copyState)}</p> : null}
        </section>
        ) : null}

        {target === null && generation.runId !== null && handoff.kind === "accepted" && handoff.value !== null && handoff.receipt.target.runId === generation.runId ? <p className="compose-privacy" role="status">編集内容はこの画面で保持しています。次の生成に引き継ぎます。未保存の内容は、再読み込みすると失われます。</p> : null}
        <section className="compose-submit-card" aria-labelledby="seisaku-generate-title">
          <div>
            <h2 id="seisaku-generate-title">製作レシピの生成</h2>
            <p id="seisaku-generation-note" className="compose-submit-card__note">確認した素材・対象年齢・季節を送信します。再生成時は現在の編集内容を新しい下書きへ引き継ぎます。AIの原文は別に確認できます。</p>
            {view.kind === "draft" && !editorIdle ? <p role="status">保存済みの編集を確認してから再生成できます。下書きを取得できない場合は「保存内容を再読込」を押してください。</p> : null}
          </div>
          {submission?.kind === "quota_rejected" ? <p className="form-message form-message--error" role="alert">{submission.retry === "explicit"
            ? "利用枠を超えています。入力と編集内容は保持しています。利用枠を確認してから、生成ボタンで再試行してください。"
            : "利用枠を超えています。送信情報を消去できないため、再送を止めています。入力と編集内容は保持しています。"}</p> : null}
          {submission?.kind === "suspended_rejected" ? <p className="form-message form-message--error" role="alert">{textSuspensionMessage(submission)}</p> : null}
          {submissionError !== null ? <p className="form-message form-message--error" role="alert">{submissionError}</p> : null}
          <button className="compose-generate form-primary-button" type="submit" disabled={!canGenerate} aria-disabled={!canGenerate} aria-describedby="seisaku-generation-note">
            {generation.busy ? "生成状況を確認中…" : generation.runId === null ? "製作レシピを生成" : "製作レシピを再生成"}
          </button>
        </section>
      </form>
      {discardRecoveryOpen && generation.unknownRecovery === "discard" ? <SeisakuRecoveryDialog onStay={() => setDiscardRecoveryOpen(false)} onDiscard={discardUnknown} locked={editorOperating} error={submissionError} /> : null}
      <ComposeLeaveDialog {...seisakuLeaveDialogCopy} destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} locked={editorOperating} />
    </>
  );
}
