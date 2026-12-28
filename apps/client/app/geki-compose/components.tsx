import { useCallback, useMemo, useRef, useState } from "react";
import { GEKI_GRADES, GEKI_SCRIPT_LENGTHS, gekiInputToWire, gekiScriptText, type GekiInputField } from "@minori/contracts";

import { ComposeLeaveDialog } from "../compose-leave-guard";
import { textUnavailableCopy } from "../text-generation/copy";
import { GardenGenerationBlock } from "../generation-block/garden-block";
import { GardenSelector } from "../garden-selector";
import { ComposePrivacyCheck } from "../compose-privacy-check";
import type { ComposeScreenField } from "../compose-check";
import { useComposeCheckFocus } from "../compose-check-focus";
import { gardenFeatureStop, selectedGarden, type GardenRecheck, type GardenState } from "../garden-model";
import { GenerationProgress } from "../generation-progress.js";
import { GenerationDoneMark } from "../generation-done-mark.js";
import { useIsMounted } from "../platform/use-is-mounted.js";
import { useLatest } from "../platform/use-latest.js";
import { PersistentTextEditor, useTextEditorTarget, type TextEditorState, type TextEditorTarget } from "../shared-form/persistent-editor";
import { textRunAccessDenied, textSuspensionMessage, useTextGeneration, type TextRunReceipt, type TextSubmissionResult } from "../text-generation/hooks";
import { TextRequestRejectionRegion } from "../text-generation/request-rejection";
import { textRunAcceptedPush, type TextRunLocation } from "../text-generation/navigation";
import { GekiChildrenCountContext, GekiDraftBody } from "./draft-body";
import { gekiHasUnsavedWork, gekiRunView } from "./model";
import { gekiLeaveDialogCopy, useGekiNavigationGuard } from "./navigation-guard";
import { checkGekiInput, createGekiCheckState, createGekiInputDraft, reduceGekiCheck, type GekiCheckAction, type GekiCheckState, type GekiInputDraft } from "./phases";
import { GekiRecoveryDialog } from "./recovery-dialog";

const GEKI_FIELD_IDS: Readonly<Record<ComposeScreenField<GekiInputField>, string>> = {
  grade: "geki-grade",
  children_count: "geki-children-count",
  script_length: "geki-script-length",
  theme: "geki-theme",
  cast_request: "geki-cast-request",
  notes: "geki-notes",
};

function GekiInputCard({ input, check, disabled, onEdit, onCheck }: {
  readonly input: GekiInputDraft;
  readonly check: GekiCheckState;
  readonly disabled: boolean;
  readonly onEdit: (field: keyof GekiInputDraft, value: string) => void;
  readonly onCheck: (action: GekiCheckAction) => void;
}) {
  return (
    <section className="compose-card" aria-labelledby="geki-input-title">
      <div className="compose-card__heading">
        <h2 id="geki-input-title">劇の条件を入力</h2>
        <span className="compose-badge">下書き</span>
      </div>

      <div className="compose-options geki-compose-options">
        <label className="compose-field" htmlFor={GEKI_FIELD_IDS.grade}>
          <span>学年 <small>必須</small></span>
          <select id={GEKI_FIELD_IDS.grade} disabled={disabled} value={input.grade} onChange={(event) => onEdit("grade", event.currentTarget.value)} required>
            <option value="">選んでください</option>
            {GEKI_GRADES.map((grade) => <option key={grade} value={grade}>{grade}</option>)}
          </select>
        </label>
        <label className="compose-field" htmlFor={GEKI_FIELD_IDS.children_count}>
          <span>子どもの人数 <small>必須</small></span>
          <em>1〜40人。配役の合計をこの人数に合わせます。</em>
          <input id={GEKI_FIELD_IDS.children_count} type="text" inputMode="numeric" disabled={disabled} value={input.childrenCount} onChange={(event) => onEdit("childrenCount", event.currentTarget.value)} placeholder="例：12" required />
        </label>
        <label className="compose-field" htmlFor={GEKI_FIELD_IDS.script_length}>
          <span>台本の長さ <small>必須</small></span>
          <select id={GEKI_FIELD_IDS.script_length} disabled={disabled} value={input.scriptLength} onChange={(event) => onEdit("scriptLength", event.currentTarget.value)} required>
            <option value="">選んでください</option>
            {GEKI_SCRIPT_LENGTHS.map((length) => <option key={length} value={length}>{length}</option>)}
          </select>
        </label>
      </div>

      <label className="compose-field" htmlFor={GEKI_FIELD_IDS.theme}>
        <span>物語のテーマ <small>必須</small></span>
        <em>作品名を書いても、原作のセリフや歌詞は写さず独自の展開にします。</em>
        <textarea id={GEKI_FIELD_IDS.theme} disabled={disabled} value={input.theme} onChange={(event) => onEdit("theme", event.currentTarget.value)} placeholder="例：森のどうぶつのおまつり" required spellCheck="false" />
      </label>
      <label className="compose-field" htmlFor={GEKI_FIELD_IDS.cast_request}>
        <span>配役の希望 <small className="geki-compose-optional">任意</small></span>
        <textarea id={GEKI_FIELD_IDS.cast_request} disabled={disabled} value={input.castRequest} onChange={(event) => onEdit("castRequest", event.currentTarget.value)} placeholder="例：うさぎをやりたい子が多い" spellCheck="false" />
      </label>
      <label className="compose-field" htmlFor={GEKI_FIELD_IDS.notes}>
        <span>補足 <small className="geki-compose-optional">任意</small></span>
        <textarea id={GEKI_FIELD_IDS.notes} disabled={disabled} value={input.notes} onChange={(event) => onEdit("notes", event.currentTarget.value)} placeholder="例：最後にみんなで歌いたい" spellCheck="false" />
      </label>

      <p className="compose-privacy">生成ボタンを押すと入力内容を送信します。生成した台本の下書きは自動で保存されますが、入力した条件は保存されません。子どもの名前など個人情報は書かないでください。</p>
      {check.error !== null ? <p className="form-message form-message--error" role="alert">{check.error.message}</p> : null}
      {check.phase === "input" ? (
        <div className="compose-check-actions">
          <button className="compose-secondary form-primary-button" type="button" onClick={() => onCheck({ type: "continue", draft: input })}>
            確認へ進む
          </button>
        </div>
      ) : null}
    </section>
  );
}

export function GekiComposeForm({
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
  const [input, setInput] = useState<GekiInputDraft>(createGekiInputDraft);
  const [check, setCheck] = useState(createGekiCheckState);
  const [launching, setLaunching] = useState(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [discardRecoveryOpen, setDiscardRecoveryOpen] = useState(false);
  const [editorState, setEditorState] = useState<TextEditorState<"geki"> | null>(null);
  const [unsavedEditorTarget, setUnsavedEditorTarget] = useState<TextEditorTarget<"geki"> | null>(null);
  const acceptedRunId = useRef<string | null>(null);
  const isMounted = useIsMounted();
  const { privacyTitleRef, confirmedTitleRef, backToInput } = useComposeCheckFocus(check, {
    fieldIds: GEKI_FIELD_IDS,
    firstField: "grade",
    back: () => setCheck((current) => reduceGekiCheck(current, { type: "back" })),
  });

  function resetAll() {
    acceptedRunId.current = null;
    setInput(createGekiInputDraft());
    setCheck(createGekiCheckState());
    setEditorState(null);
    setUnsavedEditorTarget(null);
    setLaunching(false);
    setSubmissionError(null);
    setDiscardRecoveryOpen(false);
  }

  const generation = useTextGeneration({
    featureId: "geki",
    organizationId: gardenState.selectedGardenId,
    gardenStop: gardenFeatureStop(selectedGarden(gardenState), "geki"),
    onGardenStopped: onRecheckGardens,
    userId,
    onUnauthorized,
    requestRejection: "keep_input",
    onRunError: (reason) => { if (textRunAccessDenied(reason)) resetAll(); },
  });
  const view = useMemo(() => gekiRunView(generation.state), [generation.state]);
  const artifactId = view.kind === "draft" && generation.state.kind === "ready" ? generation.state.run.result?.reference ?? null : null;
  const editorTarget = useTextEditorTarget(generation.client, artifactId);
  const editor = editorState?.target === editorTarget && editorState.kind === "ready" ? editorState : null;
  const editorOperating = editor !== null && editor.operation !== null;
  const editorDirty = editorTarget !== null && unsavedEditorTarget === editorTarget;
  function editorChanged(state: TextEditorState<"geki">) {
    setEditorState(state);
    if (state.kind === "ready") setUnsavedEditorTarget(state.dirty ? state.target : null);
    else if (state.kind === "loading") setUnsavedEditorTarget(null);
  }
  const live = useLatest({ runId: generation.runId, editorOperating });

  const isPlannedRunPush = useCallback((current: TextRunLocation, next: TextRunLocation) => textRunAcceptedPush(acceptedRunId.current, current, next), []);
  const navigation = useGekiNavigationGuard({
    hasInput: view.kind !== "access_denied" && gekiHasUnsavedWork(input, editorDirty, launching),
    isNavigationLocked: () => live.current.editorOperating,
    selectedGardenId: gardenState.selectedGardenId,
    onSelectGarden,
    isPlannedRunPush,
    onDiscard: resetAll,
  });

  const checkedInput = checkGekiInput(input);
  const childrenCount = checkedInput.kind === "accepted" ? checkedInput.value.childrenCount : null;
  const busy = generation.busy || launching;
  const canGenerate = generation.available && check.phase === "confirmed" && !busy && !editorOperating && !editorDirty
    && (generation.state.kind === "idle" || (generation.state.kind === "ready" && view.kind !== "error" && view.kind !== "unknown"
      && ["succeeded", "failed", "cancelled"].includes(generation.state.run.status) && generation.state.run.outcome !== null));

  function rememberAcceptance(sourceRunId: string | null) {
    return (receipt: TextRunReceipt<"geki">) => {
      if (isMounted() && live.current.runId === sourceRunId) acceptedRunId.current = receipt.target.runId;
    };
  }

  function finish(result: TextSubmissionResult<"geki">) {
    if (!isMounted()) return;
    setLaunching(false);
    if (result.kind === "rejected" && result.reason === "storage_unavailable") {
      setSubmissionError("送信の準備を保存できませんでした。ブラウザの保存設定を確認してから、生成ボタンを押してください。入力と編集内容は保持しています。");
    }
  }

  async function generate() {
    if (!canGenerate) return;
    const checked = checkGekiInput(input);
    if (checked.kind === "rejected") {
      setCheck({ phase: "input", error: checked.error });
      return;
    }
    setSubmissionError(null);
    setLaunching(true);
    acceptedRunId.current = null;
    const wire = { ...gekiInputToWire(checked.value) };
    const options = { onAccepted: rememberAcceptance(generation.runId) };
    finish(generation.runId === null ? await generation.submit(wire, options) : await generation.regenerate(wire, options));
  }

  async function confirmUnknown() {
    if (generation.unknownRecovery !== "confirm" || launching) return;
    setSubmissionError(null);
    setLaunching(true);
    finish(await generation.confirmUnknown({ onAccepted: rememberAcceptance(generation.runId) }));
  }

  function discardUnknown() {
    if (generation.unknownRecovery !== "discard") return;
    if (generation.discardUnknown()) {
      setDiscardRecoveryOpen(false);
      setSubmissionError(null);
    } else {
      setSubmissionError("受付不明の情報を解除できませんでした。ブラウザの保存設定を確認してください。解除前の状態を保持しています。");
    }
  }

  function editInput(field: keyof GekiInputDraft, value: string) {
    setInput((current) => ({ ...current, [field]: value }));
    setCheck((current) => reduceGekiCheck(current, { type: "edit" }));
  }

  const submission = generation.state.kind === "idle" || generation.state.kind === "ready" ? generation.state.submission : undefined;

  if (view.kind === "access_denied") {
    return (
      <>
        <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />
        <p className="form-message form-message--error" role="alert">{view.message}</p>
      </>
    );
  }

  const failedView = view.kind === "error" || view.kind === "failed";

  return (
    <>
      <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />
      <GardenGenerationBlock gardenState={gardenState} featureId="geki" onRecheck={onRecheckGardens} />
      <form className="compose-form compose-layout" onSubmit={(event) => { event.preventDefault(); void generate(); }} noValidate>
        <GekiInputCard input={input} check={check} disabled={busy} onEdit={editInput} onCheck={(action) => setCheck((current) => reduceGekiCheck(current, action))} />

        {check.phase === "privacy" ? (
          <ComposePrivacyCheck
            screen="geki"
            notice={{ text: "入力に子どもの名前など不要な個人情報が含まれていないか確認してください。確認後、生成ボタンを押すと入力した条件を送信します。", whenHintsFound: "keep" }}
            inputs={[input.grade, input.theme, input.childrenCount, input.scriptLength, input.castRequest, input.notes]}
            onConfirm={() => setCheck((current) => reduceGekiCheck(current, { type: "confirm" }))}
            titleRef={privacyTitleRef}
            onBack={backToInput}
          />
        ) : null}

        {check.phase === "confirmed" ? (
          <section className="compose-card" role="status" aria-labelledby="geki-confirmed-title">
            <h2 ref={confirmedTitleRef} tabIndex={-1} id="geki-confirmed-title">入力を確認しました</h2>
            <p className="compose-privacy">{generation.availability === "available" ? "生成ボタンから台本の下書きを作れます。内容の確認や修正は人が行います。" : textUnavailableCopy(generation.availability).blocked}</p>
            <button className="compose-copy" type="button" disabled={busy} onClick={backToInput}>
              入力に戻る
            </button>
          </section>
        ) : null}

        <div className="compose-layout__result" data-busy={busy || undefined}>
          {generation.generating ? <GenerationProgress label="下書きを作っています" /> : null}
          {view.kind !== "idle" ? (
            <section className={`compose-source compose-source--notice${failedView ? " compose-source--error" : ""}`} aria-labelledby="geki-result-title" aria-busy={busy}>
              <h2 id="geki-result-title">生成結果<GenerationDoneMark shown={view.kind === "draft" && generation.runSucceededHere} /></h2>
              <p role={failedView ? "alert" : "status"}>{view.message}</p>
              {generation.state.kind === "acceptance_unknown" ? <>
                {generation.unknownRecovery === "confirm" ? <button className="compose-copy" type="button" disabled={launching} onClick={() => { void confirmUnknown(); }}>受付状況を確認</button> : null}
                {generation.unknownRecovery === "discard" ? <><p>前回の送信本文がこの画面に残っていないため、受付状況を確認できません。</p><button className="compose-copy" type="button" onClick={() => setDiscardRecoveryOpen(true)}>受付不明を解除</button></> : null}
              </> : null}
              {view.kind === "observation_failed" ? <button className="compose-copy" type="button" onClick={generation.retryObservation}>実行状況を再確認</button> : null}
              {view.kind === "draft" ? (
                <>
                  {view.settlementPending ? <p className="compose-source__warning">生成結果は取得済みです。利用分の精算は確認中です。</p> : null}
                  <details>
                    <summary>AIが生成したままの台本</summary>
                    <pre>{gekiScriptText(view.draft)}</pre>
                  </details>
                </>
              ) : null}
            </section>
          ) : null}
          <TextRequestRejectionRegion submission={submission} />

          {editorTarget !== null ? (
            <fieldset className="text-draft-editor-frame" disabled={busy}>
              <GekiChildrenCountContext value={childrenCount}>
                <PersistentTextEditor target={editorTarget} onChange={editorChanged} onUnauthorized={onUnauthorized} body={GekiDraftBody} />
              </GekiChildrenCountContext>
            </fieldset>
          ) : null}
        </div>

        <section className="compose-submit-card" aria-labelledby="geki-generate-title">
          <div>
            <h2 id="geki-generate-title">劇脚本の生成</h2>
            <p id="geki-generation-note" className="compose-submit-card__note">確認した条件を送信します。再生成すると新しい台本の下書きを作ります。前の下書きは実行結果の一覧から開けます。</p>
          </div>
          {submission?.kind === "quota_rejected" ? <p className="form-message form-message--error" role="alert">{submission.retry === "explicit"
            ? "利用枠を超えています。入力と編集内容は保持しています。利用枠を確認してから、生成ボタンで再試行してください。"
            : "利用枠を超えています。送信情報を消去できないため、再送を止めています。入力と編集内容は保持しています。"}</p> : null}
          {submission?.kind === "suspended_rejected" ? <p className="form-message form-message--error" role="alert">{textSuspensionMessage(submission)}</p> : null}
          {submissionError !== null ? <p className="form-message form-message--error" role="alert">{submissionError}</p> : null}
          <button className="compose-generate form-primary-button" type="submit" disabled={!canGenerate} aria-disabled={!canGenerate} aria-describedby="geki-generation-note">
            {busy ? "生成状況を確認中…" : generation.runId === null ? "劇脚本を生成" : "劇脚本を再生成"}
          </button>
        </section>
      </form>
      {discardRecoveryOpen && generation.unknownRecovery === "discard" ? <GekiRecoveryDialog onStay={() => setDiscardRecoveryOpen(false)} onDiscard={discardUnknown} error={submissionError} /> : null}
      <ComposeLeaveDialog {...gekiLeaveDialogCopy} destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} locked={editorOperating} />
    </>
  );
}
