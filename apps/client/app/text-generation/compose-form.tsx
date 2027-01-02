import type { TextDraftByFeature, TextFieldFeatureId } from "@minori/contracts";
import { useMemo, useState } from "react";

import { RefusedRunGuide, TextRecoveryGuide } from "../acceptance-recovery/guide";
import { AcceptanceReleaseDialog } from "../acceptance-recovery/release-dialog";
import { useAcceptanceRelease } from "../acceptance-recovery/use-release.js";
import { useStartOver } from "../acceptance-recovery/use-start-over.js";
import type { ComposeFormProps } from "../compose-form-props";
import { ComposeCardHeading, ComposeInputCard } from "../compose-card";
import { ComposeCopyStatus } from "../compose-copy-status";
import { ComposeLeaveDialog } from "../compose-leave-guard";
import { ComposePrivacyCheck } from "../compose-privacy-check";
import { CopyLabel } from "../copy-label.js";
import { gardenFeatureStop, selectedGarden } from "../garden-model";
import { GardenSelector } from "../garden-selector";
import { GardenGenerationBlock } from "../generation-block/garden-block";
import { GenerationProgress } from "../generation-progress.js";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useGeneratedMaterials } from "../shared-form/generated-materials";
import { PersistentTextEditor, replaceableTextEditor, textEditorUnsaved, type TextEditorState } from "../shared-form/persistent-editor";
import type { TextField } from "../shared-form/persistent-editor-model";
import { TextConfirmedCard, TextGenerateCard, TextRunCard } from "./compose-cards";
import {
  blankTextDraft,
  editTextDraft,
  oversizedTextField,
  shownTextInputNames,
  textComposeRequest,
  textComposeRunView,
  textDraftEdits,
  textDraftValue,
  textLeaveDialogCopy,
  textOutputFields,
  textOutputIsSingleLine,
  textOutputLabel,
  type TextComposeDefinition,
  type TextDraftEdits,
} from "./compose-definition";
import { textCopyMessage, useDraftCopy, type TextCopyState } from "./draft-copy";
import { useGeneratedDraftEditor } from "./draft-editor";
import { textHandoffSeed } from "./draft-handoff";
import { useTextDraftSubmission } from "./draft-submission";
import { textRunClosing, useTextGeneration } from "./hooks";
import { InputRows } from "./input-rows";
import { useTextRunLeaveGuard } from "./leave-guard";
import { TextRequestRejectionRegion } from "./request-rejection";
import { textRunAllowsGeneration } from "./run-view";
import { useFieldInputs } from "./use-field-inputs";

function TextOriginal({ text }: { readonly text: string }) {
  return text.trim() === "" ? <p className="compose-source__note">AIはこの項目を空のままにしました。</p> : <pre>{text}</pre>;
}

function ManualDraftCard<F extends TextFieldFeatureId, Field extends string>({ definition, draft, disabled, oversized, copied, onEdit, onCopy }: {
  readonly definition: TextComposeDefinition<F, Field>;
  readonly draft: TextDraftByFeature[F];
  readonly disabled: boolean;
  readonly oversized: TextField<F> | null;
  readonly copied: TextCopyState<TextField<F>> | null;
  readonly onEdit: (field: TextField<F>, value: string) => void;
  readonly onCopy: (field: TextField<F>) => void;
}) {
  const { featureId, outputMaxLength, copy } = definition;
  return (
    <section className="compose-card" aria-labelledby={`${featureId}-edit-title`}>
      <ComposeCardHeading id={`${featureId}-edit-title`} heading={copy.manualHeading} badge="下書き" />
      {textOutputFields(featureId).map((field) => {
        const label = textOutputLabel(featureId, field);
        const id = `${featureId}-${field}`;
        const control = {
          id,
          value: textDraftValue<F>(draft, field),
          disabled,
          "aria-invalid": oversized === field,
          placeholder: `${label}を入力`,
        } as const;
        return (
          <div className="compose-edit-field" key={field}>
            <div className="compose-field__label">
              <label htmlFor={id}>{label}</label>
              <button className="compose-copy compose-copy--field" type="button" onClick={() => onCopy(field)}>
                <CopyLabel copied={copied?.kind === "success" && copied.field === field}>{label}をコピー</CopyLabel>
              </button>
            </div>
            {textOutputIsSingleLine(featureId, field)
              ? <input {...control} type="text" onChange={(event) => onEdit(field, event.currentTarget.value)} />
              : <textarea {...control} spellCheck="false" onChange={(event) => onEdit(field, event.currentTarget.value)} />}
          </div>
        );
      })}
      {oversized !== null ? <p className="form-message form-message--error" role="alert">{textOutputLabel(featureId, oversized)}{`は${outputMaxLength}文字以内で入力してください。編集内容は保持しています。`}</p> : null}
      <p className="compose-privacy">生成前の編集は、生成した下書きへ引き継ぎます。まだ自動保存されていません。</p>
      <ComposeCopyStatus state={copied} message={(state) => textCopyMessage(state, textOutputLabel(featureId, state.field))} />
    </section>
  );
}

export function TextFieldComposeForm<F extends TextFieldFeatureId, Field extends string>({
  definition,
  gardenState,
  userId,
  onUnauthorized,
  onSelectGarden,
  onRefreshGardens,
  onRecheckGardens,
}: ComposeFormProps & { readonly definition: TextComposeDefinition<F, Field> }) {
  const { featureId, copy } = definition;
  const outputs = textOutputFields(featureId);
  const entry = useFieldInputs(definition);
  const { values, check } = entry;
  const [manualDraft, setManualDraft] = useState<TextDraftByFeature[F] | null>(null);
  const [oversized, setOversized] = useState<TextField<F> | null>(null);
  const draftCopy = useDraftCopy<TextField<F>>();
  const materials = useGeneratedMaterials(values);

  const generation = useTextGeneration({
    featureId,
    organizationId: gardenState.selectedGardenId,
    gardenStop: gardenFeatureStop(selectedGarden(gardenState), featureId),
    onGardenStopped: onRecheckGardens,
    userId,
    onUnauthorized,
    onRunError: (reason) => { if (textRunClosing(featureId, reason) === "erase_and_close") discardAll(); },
  });
  const view = useMemo(() => textComposeRunView(definition, generation.state), [definition, generation.state]);
  const accessDenied = view.kind === "access_denied";

  const editor = useGeneratedDraftEditor(generation, view);
  const { target } = editor;
  const submission = useTextDraftSubmission(generation, editor.isOperating);
  const { handoff } = submission;
  const initialDraft = useMemo(
    () => view.kind === "draft" ? textHandoffSeed(handoff, generation.state, target, view.draft) : undefined,
    [generation.state, handoff, target, view],
  );

  const release = useAcceptanceRelease(featureId, generation);
  const startOver = useStartOver({ ready: !accessDenied && !generation.busy, firstFieldId: entry.firstFieldId, startOver: generation.startOver });

  const savedDraftRunId = target !== null && editor.replaceable && !editor.unsaved ? generation.runId : null;
  const heldForRun = handoff.kind === "accepted" && handoff.edits !== null && handoff.receipt.target.runId === generation.runId;
  const draftDisabled = generation.busy || submission.pending;
  const navigation = useTextRunLeaveGuard({
    hasUnsavedWork: !accessDenied && (editor.unsaved || submission.pending || materials.differFromSavedDraft(savedDraftRunId)
      || (generation.runId === null && manualDraft !== null) || (!editor.ready && heldForRun)),
    selectedGardenId: gardenState.selectedGardenId,
    onSelectGarden,
    isNavigationLocked: editor.isOperating,
    isPlannedRunPush: submission.isPlannedRunPush,
    onDiscard: discardAll,
  });
  useKeyedSubscription(accessDenied ? "hidden" : "shown", () => {
    if (accessDenied) draftCopy.abandon();
  });

  const canGenerate = generation.available && check.phase === "confirmed" && !generation.busy && !submission.pending
    && textRunAllowsGeneration(generation.state, view) && (view.kind !== "draft" || editor.replaceable);

  function discardAll() {
    submission.reset();
    draftCopy.clear();
    entry.clear();
    setManualDraft(null);
    setOversized(null);
    editor.reset();
  }

  function editorChanged(state: TextEditorState<F>) {
    if (!editor.report(state)) return;
    const unsaved = textEditorUnsaved(state, target);
    const kept = submission.latestHandoff();
    if (!unsaved && replaceableTextEditor(state, target) !== null && kept.kind === "accepted"
      && generation.state.kind === "ready" && generation.state.target === kept.receipt.target
      && generation.state.run.result?.reference === state.target.artifactId) {
      submission.releaseSavedDraft();
    }
  }

  function editsToInherit(): TextDraftEdits<F> | null {
    const drafted = editor.replaceableDraft();
    if (drafted !== null) return textDraftEdits(featureId, drafted, view.kind === "draft" ? view.draft : blankTextDraft(featureId));
    const kept = submission.latestHandoff();
    if (kept.kind === "accepted" && generation.state.kind === "ready" && generation.state.target === kept.receipt.target) return kept.edits;
    return generation.runId === null && manualDraft !== null ? textDraftEdits(featureId, manualDraft, blankTextDraft(featureId)) : null;
  }

  async function generate() {
    if (!canGenerate || submission.latestHandoff().kind === "pending" || (view.kind === "draft" && editor.replaceableDraft() === null)) return;
    const request = textComposeRequest(definition, values);
    if (request.kind === "rejected") return;
    const edits = editsToInherit();
    const oversizedField = edits === null ? null : oversizedTextField(featureId, definition.outputMaxLength, edits.draft);
    setOversized(oversizedField);
    if (oversizedField !== null) {
      document.getElementById(`${featureId}-${oversizedField}`)?.focus();
      return;
    }
    if (definition.confirmsEverySend) entry.requireConfirmation();
    await submission.send({
      input: request.input,
      edits,
      onAccepted: (runId) => materials.recordGeneratedFrom(runId, values),
    });
  }

  function editManualDraft(field: TextField<F>, value: string) {
    draftCopy.clear();
    setOversized(null);
    setManualDraft((current) => editTextDraft<F>(current ?? blankTextDraft(featureId), field, value));
  }

  const gardenSelector = <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />;
  if (view.kind === "access_denied") {
    return (
      <>
        {gardenSelector}
        <RefusedRunGuide handling={view.closing} organizationId={gardenState.selectedGardenId} onStartOver={startOver} />
      </>
    );
  }

  const shownDraft = manualDraft ?? blankTextDraft(featureId);
  const submissionNotice = generation.state.kind === "idle" || generation.state.kind === "ready" ? generation.state.submission : undefined;

  return (
    <>
      {gardenSelector}
      <GardenGenerationBlock gardenState={gardenState} featureId={featureId} onRecheck={onRecheckGardens} />
      <form className="compose-form compose-layout" onSubmit={(event) => { event.preventDefault(); void generate(); }} noValidate>
        <ComposeInputCard
          featureId={featureId}
          heading={copy.inputHeading}
          privacyNote={copy.inputNote}
          disabled={definition.confirmsEverySend === true && (generation.busy || submission.pending)}
          onContinue={entry.continueToPrivacy}
        >
          <InputRows {...entry.rows} disabled={generation.busy} />
        </ComposeInputCard>

        {check.phase === "privacy" ? (
          <ComposePrivacyCheck
            screen={featureId}
            notice={{ text: copy.privacyNotice, whenHintsFound: "keep" }}
            inputs={shownTextInputNames(entry.rows.inputs, values).map((name) => values[name])}
            onConfirm={entry.confirmPrivacy}
            titleRef={entry.privacyTitleRef}
            onBack={entry.backToInput}
          />
        ) : null}
        {check.phase === "confirmed" ? (
          <TextConfirmedCard
            featureId={featureId}
            titleRef={entry.confirmedTitleRef}
            availability={generation.availability}
            readyMessage="生成ボタンから下書きを作れます。内容の確認や修正は人が行います。"
            disabled={generation.busy}
            onBack={entry.backToInput}
          />
        ) : null}

        <div className="compose-layout__result" data-busy={generation.busy || undefined}>
          {generation.generating ? <GenerationProgress making="text" reveal={generation.submittedHere} /> : null}
          <TextRunCard
            featureId={featureId}
            view={view}
            busy={generation.busy}
            succeededHere={generation.runSucceededHere}
            messageRef={release.messageRef}
            recovery={(
              <TextRecoveryGuide
                recovery={generation.recovery}
                confirm={{ locked: !submission.canConfirmUnknown || editor.operating, onPress: () => { void submission.confirmUnknown(); } }}
                release={{ locked: editor.operating, onPress: release.ask }}
              />
            )}
            actionClassName="compose-secondary"
            onRetryObservation={generation.retryObservation}
          >
            {(generated) => (
              <>
                {initialDraft ? <p className="compose-source__note">編集内容を引き継いで下書きを開きます。保存済みの下書きがある場合は、その内容を優先します。</p> : null}
                <details>
                  <summary>{`AIが生成した原文（${outputs.length}項目）`}</summary>
                  {outputs.map((field) => (
                    <div key={field}>
                      <h3>{textOutputLabel(featureId, field)}</h3>
                      <TextOriginal text={textDraftValue<F>(generated, field)} />
                    </div>
                  ))}
                </details>
              </>
            )}
          </TextRunCard>
          <TextRequestRejectionRegion submission={submissionNotice} />
          {target !== null ? (
            <fieldset className="text-draft-editor-frame" disabled={draftDisabled}>
              <PersistentTextEditor target={target} {...(initialDraft === undefined ? {} : { initialDraft })} onChange={editorChanged} copyFields={outputs} onUnauthorized={onUnauthorized} />
            </fieldset>
          ) : null}
        </div>

        {target === null && generation.runId === null ? (
          <ManualDraftCard
            definition={definition}
            draft={shownDraft}
            disabled={draftDisabled}
            oversized={oversized}
            copied={draftCopy.state}
            onEdit={editManualDraft}
            onCopy={(field) => { void draftCopy.copy(field, textDraftValue<F>(shownDraft, field)); }}
          />
        ) : null}
        {target === null && generation.runId !== null && heldForRun
          ? <p className="compose-privacy" role="status">編集内容はこの画面で保持しています。次の生成に引き継ぎます。未保存の内容は、再読み込みすると失われます。</p>
          : null}

        <TextGenerateCard
          featureId={featureId}
          heading={copy.generateHeading}
          note={copy.generateNote}
          submission={submissionNotice}
          error={submission.error}
          canGenerate={canGenerate}
          titleRef={release.generateTitleRef}
          buttonLabel={generation.busy ? "生成状況を確認中…" : generation.runId === null ? copy.generateButton : copy.regenerateButton}
        >
          {view.kind === "draft" && !editor.replaceable ? <p role="status">保存済みの編集を確認してから再生成できます。下書きを取得できない場合は「保存内容を再読込」を押してください。</p> : null}
        </TextGenerateCard>
      </form>
      <AcceptanceReleaseDialog featureId={featureId} confirmation={release.confirmation} locked={editor.operating} onReleased={submission.released} />
      <ComposeLeaveDialog {...textLeaveDialogCopy(definition)} destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} locked={editor.operating} />
    </>
  );
}
