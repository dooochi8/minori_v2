import type { TextDraftByFeature, TextFieldFeatureId } from "@minori/contracts";
import { useMemo, useRef, useState } from "react";

import type { ComposeCheckState, ComposeScreenField } from "../compose-check";
import { useComposeCheckFocus } from "../compose-check-focus";
import { ComposeCopyStatus } from "../compose-copy-status";
import { ComposeField, type ComposeFieldBinding } from "../compose-field";
import { ComposeLeaveDialog } from "../compose-leave-guard";
import { ComposePrivacyCheck } from "../compose-privacy-check";
import { CopyLabel } from "../copy-label.js";
import { gardenFeatureStop, selectedGarden } from "../garden-model";
import { GardenSelector } from "../garden-selector";
import { GardenGenerationBlock } from "../generation-block/garden-block";
import { GenerationProgress } from "../generation-progress.js";
import { focusIsOutside, useFocusOnChange } from "../platform/use-focus-on-change.js";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useGeneratedMaterials } from "../shared-form/generated-materials";
import { PersistentTextEditor, replaceableTextEditor, textEditorUnsaved, type TextEditorState } from "../shared-form/persistent-editor";
import type { TextField } from "../shared-form/persistent-editor-model";
import { TextConfirmedCard, TextGenerateCard, TextInputCard, TextRunCard, TextUnknownRecoveryDialog } from "./compose-cards";
import {
  blankTextDraft,
  blankTextInputs,
  editTextDraft,
  oversizedTextField,
  shownTextInputNames,
  shownTextInputRows,
  textComposeRequest,
  textComposeRunView,
  textDraftEdits,
  textDraftValue,
  textInputError,
  textInputIds,
  textInputNames,
  textLeaveDialogCopy,
  textOutputFields,
  textOutputIsSingleLine,
  textOutputLabel,
  unchosenLabel,
  type TextComposeDefinition,
  type TextComposeInput,
  type TextComposeInputs,
  type TextComposeValues,
  type TextDraftEdits,
} from "./compose-definition";
import type { TextComposeFormProps } from "./compose-page";
import { TEXT_UNKNOWN_KEEPS_WRITING } from "./copy";
import { textCopyMessage, useDraftCopy, type TextCopyState } from "./draft-copy";
import { useGeneratedDraftEditor } from "./draft-editor";
import { textHandoffSeed } from "./draft-handoff";
import { useTextDraftSubmission } from "./draft-submission";
import { textRunAccessDenied, useTextGeneration } from "./hooks";
import { createTextInputCheck, reduceTextInputCheck, type TextInputCheckAction } from "./input-check";
import { useTextRunLeaveGuard } from "./leave-guard";
import { TextRequestRejectionRegion } from "./request-rejection";
import { textRunAllowsGeneration } from "./run-view";

function InputField({ input, binding, value, disabled, onEdit }: {
  readonly input: TextComposeInput;
  readonly binding: ComposeFieldBinding;
  readonly value: string;
  readonly disabled: boolean;
  readonly onEdit: (value: string) => void;
}) {
  const shared = { value, disabled, required: input.required } as const;
  return (
    <ComposeField {...binding} label={input.label} requirement={input.required ? "必須" : "任意"} hint={input.hint}>
      {(control) => {
        if ("choices" in input) {
          return (
            <select {...control} {...shared} onChange={(event) => onEdit(event.currentTarget.value)}>
              <option value="">{unchosenLabel(input)}</option>
              {input.choices.map((choice) => <option key={choice} value={choice}>{choice}</option>)}
            </select>
          );
        }
        const written = { ...shared, placeholder: input.placeholder, spellCheck: "false" } as const;
        return input.multiline
          ? <textarea {...control} {...written} onChange={(event) => onEdit(event.currentTarget.value)} />
          : <input {...control} {...written} type="text" onChange={(event) => onEdit(event.currentTarget.value)} />;
      }}
    </ComposeField>
  );
}

function TextOriginal({ text }: { readonly text: string }) {
  return text.trim() === "" ? <p className="compose-source__note">AIはこの項目を空のままにしました。</p> : <pre>{text}</pre>;
}

function InputRows<Name extends string>({ inputs, inputField, values, disabled, onEdit }: {
  readonly inputs: TextComposeInputs<Name>;
  readonly inputField: (name: Name) => ComposeFieldBinding;
  readonly values: TextComposeValues<Name>;
  readonly disabled: boolean;
  readonly onEdit: (name: Name, value: string) => void;
}) {
  return shownTextInputRows(inputs, values).map((row) => {
    const fields = row.map((name) => (
      <InputField key={name} input={inputs[name]} binding={inputField(name)} value={values[name]} disabled={disabled} onEdit={(value) => onEdit(name, value)} />
    ));
    return row.length === 1 ? fields : <div className="compose-options" key={row.join(" ")}>{fields}</div>;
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
  const { featureId, outputMaxLength, copy } = definition;
  return (
    <section className="compose-card" aria-labelledby={`${featureId}-edit-title`}>
      <div className="compose-card__heading">
        <h2 id={`${featureId}-edit-title`}>{copy.manualHeading}</h2>
        <span className="compose-badge">下書き</span>
      </div>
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
  const { featureId, copy } = definition;
  const inputs: TextComposeInputs<Name> = definition.inputs;
  const outputs = textOutputFields(featureId);
  const inputIds = useMemo(() => textInputIds(featureId, inputs), [featureId, inputs]);
  const [values, setValues] = useState<TextComposeValues<Name>>(() => blankTextInputs(inputs));
  const [check, setCheck] = useState<ComposeCheckState<Field>>(createTextInputCheck);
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
    requestRejection: "keep_input_and_unknown",
    onRunError: (reason) => { if (textRunAccessDenied(reason)) discardAll(); },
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

  const runMessage = useRef<HTMLParagraphElement>(null);
  const generateTitle = useRef<HTMLHeadingElement>(null);
  const [released, setReleased] = useState<symbol | null>(null);
  const unconfirmed = generation.state.kind === "acceptance_unknown" && generation.state.unconfirmed !== undefined ? generation.state : null;
  useFocusOnChange(unconfirmed, () => unconfirmed === null || focusIsOutside(runMessage.current?.closest("section")) ? null : runMessage.current);
  useFocusOnChange(released, () => released === null ? null : generateTitle.current);

  const savedDraftRunId = target !== null && editor.replaceable && !editor.unsaved ? generation.runId : null;
  const heldForRun = handoff.kind === "accepted" && handoff.edits !== null && handoff.receipt.target.runId === generation.runId;
  const inputsDisabled = generation.busy;
  const draftDisabled = generation.busy || submission.pending;
  const { inputField, privacyTitleRef, confirmedTitleRef, backToInput } = useComposeCheckFocus(check, {
    fieldIds: inputIds,
    firstField: textInputNames(inputs)[0],
    back: () => advanceCheck({ type: "back" }),
  });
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

  function advanceCheck(action: TextInputCheckAction<Field, TextComposeValues<Name>>) {
    setCheck((current) => reduceTextInputCheck<Field, TextComposeValues<Name>>(current, action, (draft) => textInputError(definition, draft)));
  }

  function discardAll() {
    submission.reset();
    draftCopy.clear();
    setValues(blankTextInputs(inputs));
    setManualDraft(null);
    setOversized(null);
    editor.reset();
    setCheck(createTextInputCheck());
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
  if (accessDenied) {
    return (
      <>
        {gardenSelector}
        <p className="form-message form-message--error" role="alert">{view.message}</p>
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
        <TextInputCard
          featureId={featureId}
          heading={copy.inputHeading}
          privacyNote={copy.inputNote}
          onContinue={check.phase === "input" ? () => advanceCheck({ type: "continue", draft: values }) : null}
        >
          <InputRows
            inputs={inputs}
            inputField={inputField}
            values={values}
            disabled={inputsDisabled}
            onEdit={(name, value) => {
              setValues((current) => ({ ...current, [name]: value }));
              advanceCheck({ type: "edit", field: name });
            }}
          />
        </TextInputCard>

        {check.phase === "privacy" ? (
          <ComposePrivacyCheck
            screen={featureId}
            notice={{ text: copy.privacyNotice, whenHintsFound: "keep" }}
            inputs={shownTextInputNames(inputs, values).map((name) => values[name])}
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
          {generation.generating ? <GenerationProgress making="text" reveal={generation.submittedHere} /> : null}
          <TextRunCard
            featureId={featureId}
            view={view}
            busy={generation.busy}
            succeededHere={generation.runSucceededHere}
            actionClassName="compose-secondary"
            recovery={{
              confirm: generation.unknownRecovery === "confirm" ? {
                disabled: !submission.canConfirmUnknown || editor.operating,
                onPress: () => { void submission.confirmUnknown(); },
                note: TEXT_UNKNOWN_KEEPS_WRITING,
              } : null,
              discard: generation.unknownDiscardable ? { disabled: editor.operating, onPress: submission.openRecovery } : null,
            }}
            messageRef={runMessage}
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
          titleRef={generateTitle}
          buttonLabel={generation.busy ? "生成状況を確認中…" : generation.runId === null ? copy.generateButton : copy.regenerateButton}
        >
          {view.kind === "draft" && !editor.replaceable ? <p role="status">保存済みの編集を確認してから再生成できます。下書きを取得できない場合は「保存内容を再読込」を押してください。</p> : null}
        </TextGenerateCard>
      </form>
      {submission.recoveryOpen && generation.unknownDiscardable ? (
        <TextUnknownRecoveryDialog
          featureId={featureId}
          locked={editor.operating}
          error={submission.error}
          onStay={submission.closeRecovery}
          onDiscard={() => { if (submission.discardUnknown()) setReleased(Symbol("released")); }}
        />
      ) : null}
      <ComposeLeaveDialog {...textLeaveDialogCopy(definition)} destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} locked={editor.operating} />
    </>
  );
}
