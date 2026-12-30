import { useCallback, useMemo, useRef, useState } from "react";
import { GEKI_GRADES, GEKI_SCRIPT_LENGTHS, gekiInputToWire, gekiScriptText, type GekiInputField } from "@minori/contracts";

import { ComposeLeaveDialog } from "../compose-leave-guard";
import { GardenGenerationBlock } from "../generation-block/garden-block";
import { GardenSelector } from "../garden-selector";
import { ComposePrivacyCheck } from "../compose-privacy-check";
import type { ComposeScreenField, PlacedComposeError } from "../compose-check";
import { useComposeCheckFocus } from "../compose-check-focus";
import { ComposeField } from "../compose-field";
import { gardenFeatureStop, selectedGarden } from "../garden-model";
import { GenerationProgress } from "../generation-progress.js";
import { useIsMounted } from "../platform/use-is-mounted.js";
import { useLatest } from "../platform/use-latest.js";
import { PersistentTextEditor, textEditorUnsaved, useTextEditorTarget, type TextEditorState } from "../shared-form/persistent-editor";
import { TextConfirmedCard, TextGenerateCard, TextInputCard, TextRunCard, TextUnknownRecoveryDialog } from "../text-generation/compose-cards";
import type { TextComposeFormProps } from "../text-generation/compose-page";
import { TEXT_UNKNOWN_DISCARD_FAILED } from "../text-generation/copy";
import { createTextInputCheck } from "../text-generation/input-check";
import { useTextRunLeaveGuard } from "../text-generation/leave-guard";
import { textRunAllowsGeneration } from "../text-generation/run-view";
import { textRunAccessDenied, useTextGeneration, type TextRunReceipt, type TextSubmissionResult } from "../text-generation/hooks";
import { TextRequestRejectionRegion } from "../text-generation/request-rejection";
import { textRunAcceptedPush, type TextRunLocation } from "../text-generation/navigation";
import { GekiChildrenCountContext, GekiDraftBody } from "./draft-body";
import { gekiHasUnsavedWork, gekiRunView } from "./model";
import { gekiLeaveDialogCopy } from "./leave-copy";
import { checkGekiInput, createGekiInputDraft, reduceGekiCheck, type GekiCheckAction, type GekiCheckState, type GekiInputDraft } from "./phases";

const GEKI_FIELD_IDS: Readonly<Record<ComposeScreenField<GekiInputField>, string>> = {
  grade: "geki-grade",
  children_count: "geki-children-count",
  script_length: "geki-script-length",
  theme: "geki-theme",
  cast_request: "geki-cast-request",
  notes: "geki-notes",
};

function GekiInputCard({ input, check, error, disabled, onEdit, onCheck }: {
  readonly input: GekiInputDraft;
  readonly check: GekiCheckState;
  readonly error: PlacedComposeError | null;
  readonly disabled: boolean;
  readonly onEdit: (field: keyof GekiInputDraft, value: string) => void;
  readonly onCheck: (action: GekiCheckAction) => void;
}) {
  return (
    <TextInputCard
      featureId="geki"
      heading="劇の条件を入力"
      privacyNote="生成ボタンを押すと入力内容を送信します。生成した台本の下書きは自動で保存されますが、入力した条件は保存されません。子どもの名前など個人情報は書かないでください。"
      onContinue={check.phase === "input" ? () => onCheck({ type: "continue", draft: input }) : null}
    >
      <div className="compose-options geki-compose-options">
        <ComposeField id={GEKI_FIELD_IDS.grade} error={error}>
          {(control) => (
            <>
              <span>学年 <small>必須</small></span>
              <select {...control} disabled={disabled} value={input.grade} onChange={(event) => onEdit("grade", event.currentTarget.value)} required>
                <option value="">選んでください</option>
                {GEKI_GRADES.map((grade) => <option key={grade} value={grade}>{grade}</option>)}
              </select>
            </>
          )}
        </ComposeField>
        <ComposeField id={GEKI_FIELD_IDS.children_count} error={error}>
          {(control) => (
            <>
              <span>子どもの人数 <small>必須</small></span>
              <em>1〜40人。配役の合計をこの人数に合わせます。</em>
              <input {...control} type="text" inputMode="numeric" disabled={disabled} value={input.childrenCount} onChange={(event) => onEdit("childrenCount", event.currentTarget.value)} placeholder="例：12" required />
            </>
          )}
        </ComposeField>
        <ComposeField id={GEKI_FIELD_IDS.script_length} error={error}>
          {(control) => (
            <>
              <span>台本の長さ <small>必須</small></span>
              <select {...control} disabled={disabled} value={input.scriptLength} onChange={(event) => onEdit("scriptLength", event.currentTarget.value)} required>
                <option value="">選んでください</option>
                {GEKI_SCRIPT_LENGTHS.map((length) => <option key={length} value={length}>{length}</option>)}
              </select>
            </>
          )}
        </ComposeField>
      </div>

      <ComposeField id={GEKI_FIELD_IDS.theme} error={error}>
        {(control) => (
          <>
            <span>物語のテーマ <small>必須</small></span>
            <em>作品名を書いても、原作のセリフや歌詞は写さず独自の展開にします。</em>
            <textarea {...control} disabled={disabled} value={input.theme} onChange={(event) => onEdit("theme", event.currentTarget.value)} placeholder="例：森のどうぶつのおまつり" required spellCheck="false" />
          </>
        )}
      </ComposeField>
      <ComposeField id={GEKI_FIELD_IDS.cast_request} error={error}>
        {(control) => (
          <>
            <span>配役の希望 <small className="geki-compose-optional">任意</small></span>
            <textarea {...control} disabled={disabled} value={input.castRequest} onChange={(event) => onEdit("castRequest", event.currentTarget.value)} placeholder="例：うさぎをやりたい子が多い" spellCheck="false" />
          </>
        )}
      </ComposeField>
      <ComposeField id={GEKI_FIELD_IDS.notes} error={error}>
        {(control) => (
          <>
            <span>補足 <small className="geki-compose-optional">任意</small></span>
            <textarea {...control} disabled={disabled} value={input.notes} onChange={(event) => onEdit("notes", event.currentTarget.value)} placeholder="例：最後にみんなで歌いたい" spellCheck="false" />
          </>
        )}
      </ComposeField>
    </TextInputCard>
  );
}

export function GekiComposeForm({
  gardenState,
  userId,
  onUnauthorized,
  onSelectGarden,
  onRefreshGardens,
  onRecheckGardens,
}: TextComposeFormProps) {
  const [input, setInput] = useState<GekiInputDraft>(createGekiInputDraft);
  const [check, setCheck] = useState<GekiCheckState>(createTextInputCheck);
  const [launching, setLaunching] = useState(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [discardRecoveryOpen, setDiscardRecoveryOpen] = useState(false);
  const [editorState, setEditorState] = useState<TextEditorState<"geki"> | null>(null);
  const acceptedRunId = useRef<string | null>(null);
  const isMounted = useIsMounted();
  const { inputError, privacyTitleRef, confirmedTitleRef, backToInput } = useComposeCheckFocus(check, {
    fieldIds: GEKI_FIELD_IDS,
    firstField: "grade",
    back: () => setCheck((current) => reduceGekiCheck(current, { type: "back" })),
  });

  function resetAll() {
    acceptedRunId.current = null;
    setInput(createGekiInputDraft());
    setCheck(createTextInputCheck());
    setEditorState(null);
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
  const editorUnsaved = textEditorUnsaved(editorState, editorTarget);
  const live = useLatest({ runId: generation.runId, editorOperating });

  const isPlannedRunPush = useCallback((current: TextRunLocation, next: TextRunLocation) => textRunAcceptedPush(acceptedRunId.current, current, next), []);
  const navigation = useTextRunLeaveGuard({
    hasUnsavedWork: view.kind !== "access_denied" && gekiHasUnsavedWork(input, editorUnsaved, launching),
    isNavigationLocked: () => live.current.editorOperating,
    selectedGardenId: gardenState.selectedGardenId,
    onSelectGarden,
    isPlannedRunPush,
    onDiscard: resetAll,
  });

  const checkedInput = checkGekiInput(input);
  const childrenCount = checkedInput.kind === "accepted" ? checkedInput.value.childrenCount : null;
  const busy = generation.busy || launching;
  const canGenerate = generation.available && check.phase === "confirmed" && !busy && !editorOperating && !editorUnsaved
    && textRunAllowsGeneration(generation.state, view);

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
      setSubmissionError(TEXT_UNKNOWN_DISCARD_FAILED);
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

  return (
    <>
      <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />
      <GardenGenerationBlock gardenState={gardenState} featureId="geki" onRecheck={onRecheckGardens} />
      <form className="compose-form compose-layout" onSubmit={(event) => { event.preventDefault(); void generate(); }} noValidate>
        <GekiInputCard input={input} check={check} error={inputError} disabled={busy} onEdit={editInput} onCheck={(action) => setCheck((current) => reduceGekiCheck(current, action))} />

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
          <TextConfirmedCard
            featureId="geki"
            titleRef={confirmedTitleRef}
            availability={generation.availability}
            readyMessage="生成ボタンから台本の下書きを作れます。内容の確認や修正は人が行います。"
            disabled={busy}
            onBack={backToInput}
          />
        ) : null}

        <div className="compose-layout__result" data-busy={busy || undefined}>
          {generation.generating ? <GenerationProgress making="text" /> : null}
          <TextRunCard
            featureId="geki"
            view={view}
            busy={busy}
            succeededHere={generation.runSucceededHere}
            actionClassName="compose-copy"
            recovery={{
              kind: generation.unknownRecovery,
              confirmDisabled: launching,
              discardDisabled: false,
              onConfirm: () => { void confirmUnknown(); },
              onDiscard: () => setDiscardRecoveryOpen(true),
            }}
            onRetryObservation={generation.retryObservation}
          >
            {(generated) => (
              <details>
                <summary>AIが生成したままの台本</summary>
                <pre>{gekiScriptText(generated)}</pre>
              </details>
            )}
          </TextRunCard>
          <TextRequestRejectionRegion submission={submission} />

          {editorTarget !== null ? (
            <fieldset className="text-draft-editor-frame" disabled={busy}>
              <GekiChildrenCountContext value={childrenCount}>
                <PersistentTextEditor target={editorTarget} onChange={setEditorState} onUnauthorized={onUnauthorized} body={GekiDraftBody} />
              </GekiChildrenCountContext>
            </fieldset>
          ) : null}
        </div>

        <TextGenerateCard
          featureId="geki"
          heading="劇脚本の生成"
          note="確認した条件を送信します。再生成すると新しい台本の下書きを作ります。前の下書きは実行結果の一覧から開けます。"
          submission={submission}
          error={submissionError}
          canGenerate={canGenerate}
          buttonLabel={busy ? "生成状況を確認中…" : generation.runId === null ? "劇脚本を生成" : "劇脚本を再生成"}
        />
      </form>
      {discardRecoveryOpen && generation.unknownRecovery === "discard" ? <TextUnknownRecoveryDialog featureId="geki" locked={false} onStay={() => setDiscardRecoveryOpen(false)} onDiscard={discardUnknown} error={submissionError} /> : null}
      <ComposeLeaveDialog {...gekiLeaveDialogCopy} destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} locked={editorOperating} />
    </>
  );
}
