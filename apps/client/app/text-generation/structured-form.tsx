import type { TextDraftByFeature } from "@minori/contracts";
import { useCallback, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";

import { ComposeInputCard } from "../compose-card";
import type { ComposeCheckState, ComposeScreenField } from "../compose-check";
import { useComposeCheckFocus, type ComposeCheckFocus } from "../compose-check-focus";
import { ComposeLeaveDialog } from "../compose-leave-guard";
import { ComposePrivacyCheck } from "../compose-privacy-check";
import { gardenTextStop, selectedGarden } from "../garden-model";
import { GardenSelector } from "../garden-selector";
import { GardenGenerationBlock } from "../generation-block/garden-block";
import { GenerationProgress } from "../generation-progress.js";
import { useIsMounted } from "../platform/use-is-mounted.js";
import { useLatest } from "../platform/use-latest.js";
import { PersistentTextEditor, textEditorOperating, textEditorUnsaved, useTextEditorTarget, type TextDraftBodyProps, type TextEditorState } from "../shared-form/persistent-editor";
import { TextConfirmedCard, TextGenerateCard, TextRunCard, TextUnknownRecoveryDialog } from "./compose-cards";
import type { TextComposeFormProps } from "./compose-page";
import { TEXT_UNKNOWN_DISCARD_FAILED, TEXT_UNKNOWN_KEEPS_WRITING } from "./copy";
import { textRunAccessDenied, useTextGeneration, type TextRunReceipt, type TextSubmissionResult } from "./hooks";
import { createTextInputCheck, type TextInputCheckAction } from "./input-check";
import { useTextRunLeaveGuard } from "./leave-guard";
import { textRunAcceptedPush, type TextRunLocation } from "./navigation";
import { TextRequestRejectionRegion } from "./request-rejection";
import { textRunAllowsGeneration } from "./run-view";
import { reduceStructuredCheck, structuredRunView, type StructuredComposeDefinition, type StructuredComposeValues, type StructuredTextFeatureId } from "./structured-definition";
import { useTextUnknownFocus } from "./unknown-focus.js";

export interface StructuredInputControls<Field extends string> {
  readonly input: StructuredComposeValues<Field>;
  readonly inputField: ComposeCheckFocus<Field>["inputField"];
  readonly disabled: boolean;
  readonly onEdit: (field: ComposeScreenField<Field>, value: string) => void;
}

interface StructuredComposeFormProps<F extends StructuredTextFeatureId, Field extends string> extends TextComposeFormProps {
  readonly definition: StructuredComposeDefinition<F, Field>;
  readonly inputs: (controls: StructuredInputControls<Field>) => ReactNode;
  readonly original: (draft: TextDraftByFeature[F]) => ReactNode;
  readonly editorBody: ComponentType<TextDraftBodyProps<F>>;
  readonly frameEditor?: (input: StructuredComposeValues<Field>, editor: ReactNode) => ReactNode;
}

export function StructuredComposeForm<F extends StructuredTextFeatureId, Field extends string>({
  definition,
  inputs,
  original,
  editorBody,
  frameEditor = (_input, editor) => editor,
  gardenState,
  userId,
  onUnauthorized,
  onSelectGarden,
  onRefreshGardens,
  onRecheckGardens,
}: StructuredComposeFormProps<F, Field>) {
  const { featureId, fieldIds, firstField, blankInput, request, leaveDialog, copy } = definition;
  const [input, setInput] = useState<StructuredComposeValues<Field>>(blankInput);
  const [check, setCheck] = useState<ComposeCheckState<Field>>(createTextInputCheck);
  const [launching, setLaunching] = useState(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [discardRecoveryOpen, setDiscardRecoveryOpen] = useState(false);
  const [editorState, setEditorState] = useState<TextEditorState<F> | null>(null);
  const acceptedRunId = useRef<string | null>(null);
  const isMounted = useIsMounted();
  const { inputField, privacyTitleRef, confirmedTitleRef, backToInput } = useComposeCheckFocus(check, {
    fieldIds,
    firstField,
    back: () => advanceCheck({ type: "back" }),
  });

  function advanceCheck(action: TextInputCheckAction<Field, StructuredComposeValues<Field>>) {
    setCheck((current) => reduceStructuredCheck(definition, current, action));
  }

  function resetAll() {
    acceptedRunId.current = null;
    setInput(blankInput);
    setCheck(createTextInputCheck());
    setEditorState(null);
    setLaunching(false);
    setSubmissionError(null);
    setDiscardRecoveryOpen(false);
  }

  const generation = useTextGeneration({
    featureId,
    organizationId: gardenState.selectedGardenId,
    gardenStop: gardenTextStop(selectedGarden(gardenState), featureId),
    onGardenStopped: onRecheckGardens,
    userId,
    onUnauthorized,
    requestRejection: "keep_input_and_unknown",
    onRunError: (reason) => { if (textRunAccessDenied(reason)) resetAll(); },
  });
  const view = useMemo(
    () => structuredRunView(definition, generation.state),
    [definition, generation.state],
  );
  const artifactId = view.kind === "draft" && generation.state.kind === "ready" ? generation.state.run.result?.reference ?? null : null;
  const editorTarget = useTextEditorTarget(generation.client, artifactId);
  const editorOperating = textEditorOperating(editorState, editorTarget);
  const editorUnsaved = textEditorUnsaved(editorState, editorTarget);
  const { messageRef, generateTitleRef, focusReleased } = useTextUnknownFocus(generation.state);
  const live = useLatest({ runId: generation.runId, editorOperating });

  const written: readonly string[] = Object.values(input);
  const inputWritten = written.some((value) => value.length > 0);
  const isPlannedRunPush = useCallback((current: TextRunLocation, next: TextRunLocation) => textRunAcceptedPush(acceptedRunId.current, current, next), []);
  const navigation = useTextRunLeaveGuard({
    hasUnsavedWork: view.kind !== "access_denied" && (launching || editorUnsaved || inputWritten),
    isNavigationLocked: () => live.current.editorOperating,
    selectedGardenId: gardenState.selectedGardenId,
    onSelectGarden,
    isPlannedRunPush,
    onDiscard: resetAll,
  });

  const busy = generation.busy || launching;
  const canGenerate = generation.available && check.phase === "confirmed" && !busy && !editorOperating && !editorUnsaved
    && textRunAllowsGeneration(generation.state, view);

  function rememberAcceptance(sourceRunId: string | null) {
    return (receipt: TextRunReceipt<F>) => {
      if (isMounted() && live.current.runId === sourceRunId) acceptedRunId.current = receipt.target.runId;
    };
  }

  function finish(result: TextSubmissionResult<F>) {
    if (!isMounted()) return;
    setLaunching(false);
    if (result.kind === "rejected" && result.reason === "storage_unavailable") {
      setSubmissionError("送信の準備を保存できませんでした。ブラウザの保存設定を確認してから、生成ボタンを押してください。入力と編集内容は保持しています。");
    }
  }

  async function generate() {
    if (!canGenerate) return;
    const checked = request(input);
    if (checked.kind === "rejected") {
      setCheck({ phase: "input", error: checked.error });
      return;
    }
    setSubmissionError(null);
    setLaunching(true);
    acceptedRunId.current = null;
    const wire = { ...checked.input };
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
    if (!generation.unknownDiscardable) return;
    if (generation.discardUnknown()) {
      setDiscardRecoveryOpen(false);
      setSubmissionError(null);
      focusReleased();
    } else {
      setSubmissionError(TEXT_UNKNOWN_DISCARD_FAILED);
    }
  }

  function editInput(field: ComposeScreenField<Field>, value: string) {
    setInput((current) => ({ ...current, [field]: value }));
    advanceCheck({ type: "edit", field });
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
      <GardenGenerationBlock gardenState={gardenState} featureId={featureId} onRecheck={onRecheckGardens} />
      <form className="compose-form compose-layout" onSubmit={(event) => { event.preventDefault(); void generate(); }} noValidate>
        <ComposeInputCard
          featureId={featureId}
          heading={copy.inputHeading}
          privacyNote={copy.inputNote}
          onContinue={check.phase === "input" ? () => advanceCheck({ type: "continue", draft: input }) : null}
        >
          {inputs({ input, inputField, disabled: busy, onEdit: editInput })}
        </ComposeInputCard>

        {check.phase === "privacy" ? (
          <ComposePrivacyCheck
            screen={featureId}
            notice={{ text: copy.privacyNotice, whenHintsFound: "keep" }}
            inputs={written}
            onConfirm={() => advanceCheck({ type: "confirm" })}
            titleRef={privacyTitleRef}
            onBack={backToInput}
          />
        ) : null}

        {check.phase === "confirmed" ? (
          <TextConfirmedCard
            featureId={featureId}
            titleRef={confirmedTitleRef}
            availability={generation.availability}
            readyMessage={copy.readyMessage}
            disabled={busy}
            onBack={backToInput}
          />
        ) : null}

        <div className="compose-layout__result" data-busy={busy || undefined}>
          {generation.generating ? <GenerationProgress making="text" reveal={generation.submittedHere} /> : null}
          <TextRunCard
            featureId={featureId}
            view={view}
            busy={busy}
            succeededHere={generation.runSucceededHere}
            actionClassName="compose-copy"
            recovery={{
              confirm: generation.unknownRecovery === "confirm" ? { disabled: launching, onPress: () => { void confirmUnknown(); }, note: TEXT_UNKNOWN_KEEPS_WRITING } : null,
              discard: generation.unknownDiscardable ? { disabled: false, onPress: () => setDiscardRecoveryOpen(true) } : null,
            }}
            messageRef={messageRef}
            onRetryObservation={generation.retryObservation}
          >
            {(generated) => (
              <details>
                <summary>{copy.originalHeading}</summary>
                {original(generated)}
              </details>
            )}
          </TextRunCard>
          <TextRequestRejectionRegion submission={submission} />

          {editorTarget !== null ? (
            <fieldset className="text-draft-editor-frame" disabled={busy}>
              {frameEditor(input, <PersistentTextEditor target={editorTarget} onChange={setEditorState} onUnauthorized={onUnauthorized} body={editorBody} />)}
            </fieldset>
          ) : null}
        </div>

        <TextGenerateCard
          featureId={featureId}
          heading={copy.generateHeading}
          note={copy.generateNote}
          submission={submission}
          error={submissionError}
          canGenerate={canGenerate}
          titleRef={generateTitleRef}
          buttonLabel={busy ? "生成状況を確認中…" : generation.runId === null ? copy.generateButton : copy.regenerateButton}
        />
      </form>
      {discardRecoveryOpen && generation.unknownDiscardable ? <TextUnknownRecoveryDialog featureId={featureId} locked={false} onStay={() => setDiscardRecoveryOpen(false)} onDiscard={discardUnknown} error={submissionError} /> : null}
      <ComposeLeaveDialog {...leaveDialog} destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} locked={editorOperating} />
    </>
  );
}
