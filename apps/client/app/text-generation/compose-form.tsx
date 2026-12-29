import type { TextDraftByFeature, TextFieldFeatureId } from "@minori/contracts";
import { useMemo, useRef, useState } from "react";

import type { ComposeCheckState, ComposeScreenField } from "../compose-check";
import { useComposeCheckFocus } from "../compose-check-focus";
import { ComposeCopyStatus } from "../compose-copy-status";
import { ComposeLeaveDialog } from "../compose-leave-guard";
import { ComposePrivacyCheck } from "../compose-privacy-check";
import { CopyLabel } from "../copy-label.js";
import { gardenFeatureStop, selectedGarden } from "../garden-model";
import { GardenSelector } from "../garden-selector";
import { GardenGenerationBlock } from "../generation-block/garden-block";
import { GenerationProgress } from "../generation-progress.js";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useLatest } from "../platform/use-latest.js";
import { useGeneratedMaterials } from "../shared-form/generated-materials";
import { PersistentTextEditor, textEditorUnsaved, useTextEditorTarget, type TextEditorState } from "../shared-form/persistent-editor";
import type { TextField } from "../shared-form/persistent-editor-model";
import { TextConfirmedCard, TextGenerateCard, TextInputCard, TextRunCard, TextUnknownRecoveryDialog } from "./compose-cards";
import {
  blankTextDraft,
  blankTextInputs,
  editTextDraft,
  oversizedTextField,
  textComposeRunView,
  textDraftValue,
  textInputError,
  textInputIds,
  textLeaveDialogCopy,
  textOutputIsSingleLine,
  textOutputLabel,
  type TextComposeDefinition,
  type TextComposeInput,
  type TextComposeValues,
} from "./compose-definition";
import type { TextComposeFormProps } from "./compose-page";
import { textCopyMessage, useDraftCopy, type TextCopyState } from "./draft-copy";
import { textHandoffSeed } from "./draft-handoff";
import { useTextDraftSubmission } from "./draft-submission";
import { textRunAccessDenied, useTextGeneration } from "./hooks";
import { createTextInputCheck, reduceTextInputCheck, type TextInputCheckAction } from "./input-check";
import { useTextRunLeaveGuard } from "./leave-guard";
import { TextRequestRejectionRegion } from "./request-rejection";
import { textRunAllowsGeneration } from "./run-view";

function InputField<Name extends string>({ input, id, value, disabled, onEdit }: {
  readonly input: TextComposeInput<Name>;
  readonly id: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly onEdit: (name: Name, value: string) => void;
}) {
  const control = {
    id,
    value,
    disabled,
    placeholder: input.placeholder,
    required: input.required,
    spellCheck: "false",
  } as const;
  return (
    <label className="compose-field" htmlFor={id}>
      <span>{input.label} <small>{input.required ? "必須" : "任意"}</small></span>
      {input.hint === undefined ? null : <em>{input.hint}</em>}
      {input.multiline
        ? <textarea {...control} onChange={(event) => onEdit(input.name, event.currentTarget.value)} />
        : <input {...control} type="text" onChange={(event) => onEdit(input.name, event.currentTarget.value)} />}
    </label>
  );
}

function InputRows<F extends TextFieldFeatureId, Field extends string>({ definition, ids, values, disabled, onEdit }: {
  readonly definition: TextComposeDefinition<F, Field>;
  readonly ids: Readonly<Record<ComposeScreenField<Field>, string>>;
  readonly values: TextComposeValues<ComposeScreenField<Field>>;
  readonly disabled: boolean;
  readonly onEdit: (name: ComposeScreenField<Field>, value: string) => void;
}) {
  return definition.inputRows.map((row) => {
    const fields = row.map((input) => (
      <InputField key={input.name} input={input} id={ids[input.name]} value={values[input.name]} disabled={disabled} onEdit={onEdit} />
    ));
    return row.length === 1 ? fields : <div className="compose-options" key={row[0].name}>{fields}</div>;
  });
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
  const { featureId, outputs, outputMaxLength, copy } = definition;
  return (
    <section className="compose-card" aria-labelledby={`${featureId}-edit-title`}>
      <div className="compose-card__heading">
        <h2 id={`${featureId}-edit-title`}>{copy.manualHeading}</h2>
        <span className="compose-badge">下書き</span>
      </div>
      {outputs.map((field) => {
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
              <button className="compose-copy" type="button" onClick={() => onCopy(field)}>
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
}: TextComposeFormProps & { readonly definition: TextComposeDefinition<F, Field> }) {
  type Name = ComposeScreenField<Field>;
  const { featureId, outputs, copy } = definition;
  const inputIds = useMemo(() => textInputIds(definition), [definition]);
  const [values, setValues] = useState<TextComposeValues<Name>>(() => blankTextInputs(definition));
  const [check, setCheck] = useState<ComposeCheckState<Field>>(createTextInputCheck);
  const [manualDraft, setManualDraft] = useState<TextDraftByFeature[F] | null>(null);
  const [oversized, setOversized] = useState<TextField<F> | null>(null);
  const [savedEditor, setSavedEditor] = useState<TextEditorState<F> | null>(null);
  const [rememberedArtifact, setRememberedArtifact] = useState<{ readonly runId: string; readonly artifactId: string } | null>(null);
  const currentEditor = useRef<TextEditorState<F> | null>(null);
  const draftCopy = useDraftCopy<TextField<F>>();
  const materials = useGeneratedMaterials(values);

  const generation = useTextGeneration({
    featureId,
    organizationId: gardenState.selectedGardenId,
    gardenStop: gardenFeatureStop(selectedGarden(gardenState), featureId),
    onGardenStopped: onRecheckGardens,
    userId,
    onUnauthorized,
    requestRejection: "keep_input",
    onRunError: (reason) => { if (textRunAccessDenied(reason)) discardAll(); },
  });
  const view = useMemo(() => textComposeRunView(definition, generation.state), [definition, generation.state]);
  const accessDenied = view.kind === "access_denied";

  const observedArtifactId = view.kind === "draft" && generation.state.kind === "ready" ? generation.state.run.result?.reference : undefined;
  const artifact = view.kind === "draft" && observedArtifactId && rememberedArtifact?.runId !== view.runId
    ? { runId: view.runId, artifactId: observedArtifactId } : rememberedArtifact;
  if (artifact !== rememberedArtifact) setRememberedArtifact(artifact);
  const target = useTextEditorTarget(generation.client, !accessDenied && artifact?.runId === generation.runId ? artifact.artifactId : null);
  const liveTarget = useLatest(target);
  const submission = useTextDraftSubmission(generation, isEditorOperating);
  const { handoff } = submission;
  const initialDraft = useMemo(
    () => view.kind === "draft" ? textHandoffSeed(handoff, generation.state, target) : undefined,
    [generation.state, handoff, target, view.kind],
  );

  const editorReady = savedEditor?.target === target && savedEditor?.kind === "ready";
  const editorIdle = editorReady && savedEditor.operation === null;
  const editorOperating = editorReady && savedEditor.operation !== null;
  const editorUnsaved = textEditorUnsaved(savedEditor, target);
  const savedDraftRunId = target !== null && editorIdle && !editorUnsaved ? generation.runId : null;
  const heldForRun = handoff.kind === "accepted" && handoff.value !== null && handoff.receipt.target.runId === generation.runId;
  const inputsDisabled = generation.busy;
  const draftDisabled = generation.busy || submission.pending;
  const { privacyTitleRef, confirmedTitleRef, backToInput } = useComposeCheckFocus(check, {
    fieldIds: inputIds,
    firstField: definition.inputRows[0][0].name,
    back: () => advanceCheck({ type: "back" }),
  });
  const navigation = useTextRunLeaveGuard({
    hasUnsavedWork: !accessDenied && (editorUnsaved || submission.pending || materials.differFromSavedDraft(savedDraftRunId)
      || (generation.runId === null && manualDraft !== null) || (!editorReady && heldForRun)),
    selectedGardenId: gardenState.selectedGardenId,
    onSelectGarden,
    isNavigationLocked: isEditorOperating,
    isPlannedRunPush: submission.isPlannedRunPush,
    onDiscard: discardAll,
  });
  useKeyedSubscription(accessDenied ? "hidden" : "shown", () => {
    if (accessDenied) draftCopy.abandon();
  });

  const canGenerate = generation.available && check.phase === "confirmed" && !generation.busy && !submission.pending
    && textRunAllowsGeneration(generation.state, view) && (view.kind !== "draft" || editorIdle);

  function isEditorOperating() {
    const editor = currentEditor.current;
    return editor?.target === liveTarget.current && editor?.kind === "ready" && editor.operation !== null;
  }

  function advanceCheck(action: TextInputCheckAction<TextComposeValues<Name>>) {
    setCheck((current) => reduceTextInputCheck<Field, TextComposeValues<Name>>(current, action, (draft) => textInputError(definition, draft)));
  }

  function discardAll() {
    submission.reset();
    draftCopy.clear();
    setValues(blankTextInputs(definition));
    setManualDraft(null);
    setOversized(null);
    currentEditor.current = null;
    setSavedEditor(null);
    setRememberedArtifact(null);
    setCheck(createTextInputCheck());
  }

  function editorChanged(state: TextEditorState<F>) {
    if (state.target !== target) return;
    currentEditor.current = state;
    setSavedEditor(state);
    const unsaved = textEditorUnsaved(state, target);
    const kept = submission.latestHandoff();
    if (state.kind === "ready" && !unsaved && state.operation === null && kept.kind === "accepted"
      && generation.state.kind === "ready" && generation.state.target === kept.receipt.target
      && generation.state.run.result?.reference === state.target.artifactId) {
      submission.releaseSavedDraft();
    }
  }

  function inheritedDraft(): Readonly<TextDraftByFeature[F]> | null {
    const editor = currentEditor.current;
    if (editor?.target === target && editor?.kind === "ready" && editor.operation === null) return editor.value;
    const kept = submission.latestHandoff();
    if (kept.kind === "accepted" && generation.state.kind === "ready" && generation.state.target === kept.receipt.target) return kept.value;
    return generation.runId === null ? manualDraft : null;
  }

  async function generate() {
    const editor = currentEditor.current;
    if (!canGenerate || submission.latestHandoff().kind === "pending"
      || (view.kind === "draft" && (editor?.target !== target || editor?.kind !== "ready" || editor.operation !== null))) return;
    const request = definition.toRequest(values);
    if (request.kind === "rejected") {
      advanceCheck({ type: "edit" });
      advanceCheck({ type: "continue", draft: values });
      return;
    }
    const draft = inheritedDraft();
    const oversizedField = draft === null ? null : oversizedTextField(definition, draft);
    setOversized(oversizedField);
    if (oversizedField !== null) {
      document.getElementById(`${featureId}-${oversizedField}`)?.focus();
      return;
    }
    await submission.send({
      input: request.input,
      draft,
      onAccepted: (runId) => materials.recordGeneratedFrom(runId, values),
    });
  }

  function editManualDraft(field: TextField<F>, value: string) {
    draftCopy.clear();
    setOversized(null);
    setManualDraft((current) => editTextDraft<F>(current ?? blankTextDraft(definition), field, value));
  }

  const gardenSelector = <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />;
  if (accessDenied) {
    return (
      <>
        {gardenSelector}
        <p className="form-message form-message--error" role="alert">{view.message}</p>
      </>
    );
  }

  const shownDraft = manualDraft ?? blankTextDraft(definition);
  const submissionNotice = generation.state.kind === "idle" || generation.state.kind === "ready" ? generation.state.submission : undefined;

  return (
    <>
      {gardenSelector}
      <GardenGenerationBlock gardenState={gardenState} featureId={featureId} onRecheck={onRecheckGardens} />
      <form className="compose-form compose-layout" onSubmit={(event) => { event.preventDefault(); void generate(); }} noValidate>
        <TextInputCard
          featureId={featureId}
          heading={copy.inputHeading}
          privacyNote="生成ボタンを押すと入力内容を送信します。生成後の下書きは自動保存します。生成前の編集と未保存の変更は、画面移動・園切替の前に確認してください。個人情報は必要最小限にしてください。"
          error={check.error}
          onContinue={check.phase === "input" ? () => advanceCheck({ type: "continue", draft: values }) : null}
        >
          <InputRows
            definition={definition}
            ids={inputIds}
            values={values}
            disabled={inputsDisabled}
            onEdit={(name, value) => {
              setValues((current) => ({ ...current, [name]: value }));
              advanceCheck({ type: "edit" });
            }}
          />
        </TextInputCard>

        {check.phase === "privacy" ? (
          <ComposePrivacyCheck
            screen={featureId}
            notice={{ text: copy.privacyNotice, whenHintsFound: "keep" }}
            inputs={definition.inputRows.flat().map(({ name }) => values[name])}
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
            readyMessage="生成ボタンから下書きを作れます。内容の確認や修正は人が行います。"
            disabled={generation.busy}
            onBack={backToInput}
          />
        ) : null}

        <div className="compose-layout__result" data-busy={generation.busy || undefined}>
          {generation.generating ? <GenerationProgress label="下書きを作っています" /> : null}
          <TextRunCard
            featureId={featureId}
            view={view}
            busy={generation.busy}
            succeededHere={generation.runSucceededHere}
            actionClassName="compose-secondary"
            recovery={{
              kind: generation.unknownRecovery,
              confirmDisabled: !submission.canConfirmUnknown || editorOperating,
              discardDisabled: editorOperating,
              onConfirm: () => { void submission.confirmUnknown(); },
              onDiscard: submission.openRecovery,
            }}
            onRetryObservation={generation.retryObservation}
          >
            {(generated) => (
              <>
                {initialDraft ? <p className="compose-source__note">編集内容を引き継いで下書きを開きます。保存済みの下書きがある場合は、その内容を優先します。</p> : null}
                <details>
                  <summary>{copy.generatedOriginal}</summary>
                  {outputs.map((field) => (
                    <div key={field}>
                      <h3>{textOutputLabel(featureId, field)}</h3>
                      <pre>{textDraftValue<F>(generated, field)}</pre>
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
          buttonLabel={generation.busy ? "生成状況を確認中…" : generation.runId === null ? copy.generateButton : copy.regenerateButton}
        >
          {view.kind === "draft" && !editorIdle ? <p role="status">保存済みの編集を確認してから再生成できます。下書きを取得できない場合は「保存内容を再読込」を押してください。</p> : null}
        </TextGenerateCard>
      </form>
      {submission.recoveryOpen && generation.unknownRecovery === "discard" ? (
        <TextUnknownRecoveryDialog
          featureId={featureId}
          locked={editorOperating}
          error={submission.error}
          onStay={submission.closeRecovery}
          onDiscard={submission.discardUnknown}
        />
      ) : null}
      <ComposeLeaveDialog {...textLeaveDialogCopy(definition)} destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} locked={editorOperating} />
    </>
  );
}
