import { useMemo, useRef, useState } from "react";
import { RefusedRunGuide, TextRecoveryGuide } from "../acceptance-recovery/guide";
import { AcceptanceReleaseDialog } from "../acceptance-recovery/release-dialog";
import { textRefusedRun } from "../acceptance-recovery/table.js";
import { useAcceptanceRelease } from "../acceptance-recovery/use-release.js";
import { useStartOver } from "../acceptance-recovery/use-start-over.js";
import type { ComposeFormProps } from "../compose-form-props";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";

import { TEXT_FIELD_LABELS, YOUROKU_GRADES, YOUROKU_OUTPUT_FIELDS, parseYourokuInput, yourokuInputToWire, YOUROKU_TEXT_MAX_LENGTH, type YourokuInputField, type YourokuOutputField } from "@minori/contracts";

import { ComposeLeaveDialog } from "../compose-leave-guard";
import { textUnavailableCopy } from "../text-generation/copy";
import { CopyLabel } from "../copy-label.js";
import { GardenGenerationBlock } from "../generation-block/garden-block";
import { GardenSelector } from "../garden-selector";
import { ComposeCardHeading, ComposeConfirmedCard, ComposeInputCard, ComposeSubmitCard } from "../compose-card";
import { ComposePrivacyCheck } from "../compose-privacy-check";
import { composeInputEditor, type ComposeScreenField } from "../compose-check";
import { useComposeCheckFocus } from "../compose-check-focus";
import { ComposeField } from "../compose-field";
import { gardenFeatureStop, selectedGarden } from "../garden-model";
import { GenerationProgress } from "../generation-progress.js";
import { GenerationDoneMark } from "../generation-done-mark.js";
import { createYourokuEditorState, presentYourokuRun, reduceYourokuEditor, yourokuAccessDenied, yourokuEditingDraft } from "./model";
import { PersistentTextEditor } from "../shared-form/persistent-editor";
import { manualKeptInDraft, useGeneratedMaterials } from "../shared-form/generated-materials";
import { useYourokuPersistentDraft } from "./editor";
import { oversizedTextField } from "../text-generation/compose-definition";
import { textCopyMessage, useDraftCopy } from "../text-generation/draft-copy";
import { createTextInputCheck } from "../text-generation/input-check";
import { textSuspensionMessage, useTextGeneration, type TextRunReceipt } from "../text-generation/hooks";
import { TextRequestRejectionRegion } from "../text-generation/request-rejection";
import { textSubmissionKeptInput } from "../text-generation/submission";
import { useYourokuNavigationGuard, yourokuLeaveDialogCopy } from "./navigation-guard";
import { reduceYourokuCheck, type YourokuCheckState } from "./phases";
import { ComposeCopyStatus } from "../compose-copy-status";

const YOUROKU_FIELD_IDS: Readonly<Record<ComposeScreenField<YourokuInputField>, string>> = {
  grade: "youroku-grade",
  episode: "youroku-episode",
  prior_record: "youroku-prior-record",
};

export function YourokuComposeForm({
  gardenState,
  userId,
  onUnauthorized,
  onSelectGarden,
  onRefreshGardens,
  onRecheckGardens,
}: ComposeFormProps) {
  const [grade, setGrade] = useState("");
  const [episode, setEpisode] = useState("");
  const [priorRecord, setPriorRecord] = useState("");
  const [editor, setEditor] = useState(createYourokuEditorState);
  const [accessLost, setAccessLost] = useState(false);
  const [keepEditing, setKeepEditing] = useState(true);
  const draft = yourokuEditingDraft(editor);
  const [oversizedField, setOversizedField] = useState<YourokuOutputField | null>(null);
  const draftCopy = useDraftCopy<YourokuOutputField>();
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const recoveryBusy = useRef(false);
  const [recovering, setRecovering] = useState(false);
  const [check, setCheck] = useState<YourokuCheckState>(createTextInputCheck);
  const { inputField, privacyTitleRef, confirmedTitleRef, backToInput } = useComposeCheckFocus(check, {
    fieldIds: YOUROKU_FIELD_IDS,
    firstField: "grade",
    back: () => setCheck((current) => reduceYourokuCheck(current, { type: "back" })),
  });
  const generation = useTextGeneration({
    featureId: "youroku",
    organizationId: gardenState.selectedGardenId,
    gardenStop: gardenFeatureStop(selectedGarden(gardenState), "youroku"),
    onGardenStopped: onRecheckGardens,
    userId,
    onUnauthorized: () => {
      draftCopy.abandon();
      setAccessLost(true);
      onUnauthorized();
    },
    onRunError: (reason) => { if (textRefusedRun("youroku", reason) === "erase_and_close") discardInputs(); },
  });
  const result = useMemo(() => presentYourokuRun(generation.state), [generation.state]);
  const persistent = useYourokuPersistentDraft(generation.client, generation.runId, generation.state, result, editor.edits);
  const { messageRef, ask, confirmation } = useAcceptanceRelease("youroku", generation, { titleRef: confirmedTitleRef });
  const refusedRun = !accessLost && generation.state.kind === "error" ? textRefusedRun("youroku", generation.state.reason) : null;
  const accessDenied = accessLost || yourokuAccessDenied(generation.state);
  const inputKept = !accessDenied || refusedRun === "close_keeping_input";
  const terminal = generation.state.kind === "ready" && ["succeeded", "failed", "cancelled"].includes(generation.state.run.status) && generation.state.run.outcome !== null;
  const canGenerate = persistent.draftReplaceable && generation.available && !generation.busy && (generation.state.kind === "idle" || terminal);
  const unavailableCopy = check.phase === "confirmed" && generation.availability !== "available" && !generation.busy ? textUnavailableCopy(generation.availability) : null;
  const unpublishedShown = unavailableCopy !== null;
  const submission = generation.state.kind === "idle" || generation.state.kind === "ready" ? generation.state.submission : undefined;
  const materials = useGeneratedMaterials({ grade, episode, priorRecord });
  const navigationLocked = !persistent.navigationReady || recovering;
  const navigation = useYourokuNavigationGuard({
    locked: navigationLocked,
    canLeave: () => !recoveryBusy.current && persistent.canNavigate(),
    hasUnsavedWork: inputKept && (persistent.unsaved || materials.differFromSavedDraft(persistent.savedDraftRunId) || !manualKeptInDraft(draft, persistent.savedDraft, YOUROKU_OUTPUT_FIELDS)),
    selectedGardenId: gardenState.selectedGardenId,
    allowRunChange: persistent.allowRunChange,
    onSelectGarden,
    onDiscard: discardInputs,
  });
  const startOver = useStartOver({ ready: !accessDenied && !generation.busy, firstFieldId: YOUROKU_FIELD_IDS.grade, startOver: generation.startOver, keepInput: navigation.keepInput });
  const leaveDialog = <ComposeLeaveDialog {...yourokuLeaveDialogCopy} locked={navigationLocked} destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} />;

  useKeyedSubscription(accessDenied ? "denied" : "allowed", () => {
    if (accessDenied) draftCopy.abandon();
  });

  async function generate() {
    if (check.phase !== "confirmed" || !canGenerate || accessDenied) return;
    const parsed = parseYourokuInput({ grade, episode, prior_record: priorRecord });
    if (parsed.kind === "rejected") return;
    const oversized = keepEditing && persistent.target === null ? oversizedTextField("youroku", YOUROKU_TEXT_MAX_LENGTH, draft) : null;
    setOversizedField(oversized);
    if (oversized !== null) return;
    const attempt = persistent.prepare(keepEditing);
    if (attempt === null) return;
    const input = { ...yourokuInputToWire(parsed.value) };
    setStorageUnavailable(false);
    const options = { onAccepted: (receipt: TextRunReceipt<"youroku">) => {
      if (persistent.onAccepted(attempt, receipt) !== null) materials.recordGeneratedFrom(receipt.target.runId, { grade, episode, priorRecord });
    } };
    const submitted = generation.runId === null ? await generation.submit(input, options) : await generation.regenerate(input, options);
    persistent.settle(attempt, submitted);
    if (submitted.kind === "rejected" && submitted.reason === "storage_unavailable") setStorageUnavailable(true);
  }

  async function confirmUnknown() {
    if (recoveryBusy.current || accessDenied || !persistent.canReplaceDraft()) return;
    recoveryBusy.current = true;
    try {
      setRecovering(true);
      const attempt = persistent.pendingAttempt;
      const submitted = await generation.confirmUnknown();
      if (attempt !== null) persistent.settle(attempt, submitted);
    } finally { recoveryBusy.current = false; setRecovering(false); }
  }

  function retryObservation() {
    if (!persistent.canReplaceDraft()) return;
    const oversized = persistent.inheritsManual && persistent.target === null ? oversizedTextField("youroku", YOUROKU_TEXT_MAX_LENGTH, draft) : null;
    setOversizedField(oversized);
    if (oversized === null) generation.retryObservation();
  }

  function discardInputs() {
    draftCopy.clear();
    persistent.discard();
    setGrade("");
    setEpisode("");
    setPriorRecord("");
    setEditor(createYourokuEditorState());
    setCheck(createTextInputCheck());
    setOversizedField(null);
    setKeepEditing(true);
    setStorageUnavailable(false);
  }

  const editInput = composeInputEditor(setCheck, reduceYourokuCheck);

  function updateDraft(field: YourokuOutputField, value: string) {
    draftCopy.clear();
    setOversizedField(null);
    setEditor((current) => reduceYourokuEditor(current, { type: "edit", field, value }));
  }

  if (accessDenied) {
    return <>
      <GardenSelector state={gardenState} onSelect={inputKept ? navigation.chooseGarden : onSelectGarden} onRetry={onRefreshGardens} />
      {refusedRun === null
        ? <p className="form-message form-message--error" role="alert">この実行結果を表示できません。園とログイン状態を確認して開き直してください。</p>
        : <RefusedRunGuide handling={refusedRun} organizationId={gardenState.selectedGardenId} onStartOver={startOver} />}
      {leaveDialog}
    </>;
  }

  function continueToPrivacy() {
    setCheck((current) => reduceYourokuCheck(current, { type: "continue", draft: { grade, episode, priorRecord } }));
  }

  return (
    <>
      <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />
      <GardenGenerationBlock gardenState={gardenState} featureId="youroku" onRecheck={onRecheckGardens} />
      <form className="compose-form compose-layout" onSubmit={(event) => event.preventDefault()} noValidate>
        <ComposeInputCard
          featureId="youroku"
          heading="指導要録の材料を入力"
          privacyNote="生成前に個人情報と事実を確認してください。生成後の文案と校正は自動保存されます。保存した版は明示的に残せます。入力した材料と生成前の手動編集は、この画面を離れると失われます。ログインが切れたときは安全のため表示を閉じます。個人情報は必要最小限にしてください。人の確認前は下書きです。完成や提出済みにはしません。"
          onContinue={check.phase === "input" ? continueToPrivacy : null}
        >
          <ComposeField {...inputField("grade")} label="学年" requirement="必須" hint="年少以前、年少、年中、年長から選びます。">
            {(control) => (
              <select
                {...control}
                value={grade}
                disabled={generation.busy}
                onChange={(event) => editInput("grade", () => setGrade(event.currentTarget.value))}
                required
              >
                <option value="">学年を選ぶ</option>
                {YOUROKU_GRADES.map((option) => (
                  <option key={option} value={option}>{option}</option>
                ))}
              </select>
            )}
          </ComposeField>

          <ComposeField {...inputField("episode")} label="今年のエピソード" requirement="必須" hint="見た事実だけを書きます。足りないときは、あとで不足として残します。">
            {(control) => (
              <textarea
                {...control}
                value={episode}
                disabled={generation.busy}
                onChange={(event) => editInput("episode", () => setEpisode(event.currentTarget.value))}
                placeholder="例：積み木で長い道を作り、隣の友達に通してよいと声をかけた。"
                required
                spellCheck="false"
              />
            )}
          </ComposeField>

          <ComposeField {...inputField("prior_record")} label="前年度記録" requirement="任意" hint="空欄のときは、昨年との違いを作りません。">
            {(control) => (
              <textarea
                {...control}
                value={priorRecord}
                disabled={generation.busy}
                onChange={(event) => editInput("prior_record", () => setPriorRecord(event.currentTarget.value))}
                placeholder="例：去年は積み木を一人で積んで崩していた。"
                spellCheck="false"
              />
            )}
          </ComposeField>
        </ComposeInputCard>

        {check.phase === "privacy" ? (
          <ComposePrivacyCheck
            screen="youroku"
            notice={{ text: "入力に個人情報が含まれるときは、必要な範囲か確認してください。確認後に生成ボタンを押すと、選択した園の実行として材料を送信します。", whenHintsFound: "keep" }}
            inputs={[grade, episode, priorRecord]}
            onConfirm={() => setCheck((current) => reduceYourokuCheck(current, { type: "confirm" }))}
            titleRef={privacyTitleRef}
            onBack={backToInput}
          />
        ) : null}

        {unavailableCopy !== null ? (
          <ComposeConfirmedCard
            titleId="youroku-unpublished-title"
            heading={unavailableCopy.heading}
            headingRef={confirmedTitleRef}
            message={`${unavailableCopy.lead}入力と手動編集を保持しています。人の確認前は下書きです。完成や提出済みにはしません。`}
            onBack={backToInput}
          />
        ) : null}

        <div className="compose-layout__result" data-busy={generation.busy || undefined}>
          {generation.generating ? <GenerationProgress making="text" reveal={generation.submittedHere} /> : null}
          {result.kind !== "idle" && result.kind !== "completed" ? (
            <section className={generation.recovery === null ? undefined : "compose-card"} aria-label="生成の状況">
              <p ref={messageRef} tabIndex={-1} className={generation.recovery !== null ? undefined : result.kind === "failed" || result.kind === "error" ? "form-message form-message--error" : "form-message"} role={result.kind === "failed" || result.kind === "error" ? "alert" : "status"} data-outcome={result.kind}>{result.message}</p>
              <TextRecoveryGuide
                recovery={generation.recovery}
                confirm={{ locked: recovering || !persistent.draftReplaceable, onPress: () => { void confirmUnknown(); } }}
                release={{ locked: recovering || !persistent.draftReplaceable, onPress: ask }}
              />
            </section>
          ) : null}
          {generation.state.kind === "observation_failed" ? <button className="compose-secondary" type="button" disabled={!persistent.draftReplaceable} onClick={retryObservation}>実行結果を再確認</button> : null}
          {submission?.kind === "quota_rejected" ? <p className="form-message" role="status">利用枠を超えています。現在の3欄を保持しています。{submission.retry === "explicit" ? "利用枠を確認してから、生成ボタンで再試行してください。" : "端末の受付情報を解除できません。編集内容を回収し、端末の保存状態を確認してください。"}</p> : null}
          {submission?.kind === "suspended_rejected" ? <p className="form-message" role="status">{textSuspensionMessage(submission)}</p> : null}
          <TextRequestRejectionRegion submission={submission} />
          {storageUnavailable ? <p className="form-message" role="alert">端末に受付情報を保存できず、生成を開始していません。端末の保存状態を確認してから、生成ボタンで再試行してください。</p> : null}

          {persistent.source !== null ? (
            <section className="compose-source" aria-labelledby="youroku-source-title" data-run-id={persistent.source.runId}>
              <div className="compose-source__heading">
                <h2 id="youroku-source-title">元AI出力<GenerationDoneMark shown={result.kind === "completed" && generation.runSucceededHere} /></h2>
                <span>下書き・未確認</span>
              </div>
              <p className="compose-source__note">入力にない成長や診断がないか確認してください。再生成時は、現在の3欄を引き継ぐか選べます。</p>
              {result.kind === "completed" && result.settlementPending ? <p className="form-message" role="status">利用量を確認中です。結果は下書きとして確認できます。</p> : null}
              {YOUROKU_OUTPUT_FIELDS.map((field) => <div key={field}><h3>{TEXT_FIELD_LABELS.youroku[field]}</h3><pre>{persistent.source?.draft[field]}</pre></div>)}
            </section>
          ) : null}

          {persistent.target ? (
            <fieldset className="text-draft-editor-frame" disabled={generation.busy && generation.state.kind !== "acceptance_unknown" && !textSubmissionKeptInput(submission)}>
              <PersistentTextEditor target={persistent.target} {...(persistent.initialDraft ? { initialDraft: persistent.initialDraft } : {})} onChange={persistent.onChange} copyFields={YOUROKU_OUTPUT_FIELDS}
                onUnauthorized={() => { setAccessLost(true); draftCopy.abandon(); onUnauthorized(); }} />
            </fieldset>
          ) : null}
        </div>

        {persistent.target ? null : <section className="compose-card" aria-labelledby="youroku-edit-title">
          <ComposeCardHeading id="youroku-edit-title" heading="文案と校正を編集" badge="未確認" />

          {YOUROKU_OUTPUT_FIELDS.map((field) => (
            <div className="compose-edit-field" key={field}>
              <div className="compose-field__label">
                <label htmlFor={`youroku-${field}`}>{TEXT_FIELD_LABELS.youroku[field]}</label>
                <button className="compose-copy compose-copy--field" type="button" onClick={() => { void draftCopy.copy(field, draft[field]); }}>
                  <CopyLabel copied={draftCopy.state?.kind === "success" && draftCopy.state.field === field}>{TEXT_FIELD_LABELS.youroku[field]}をコピー</CopyLabel>
                </button>
              </div>
              <textarea
                id={`youroku-${field}`}
                value={draft[field]}
                aria-invalid={oversizedField === field}
                aria-describedby={oversizedField === field ? `youroku-${field}-error` : undefined}
                disabled={generation.busy}
                onChange={(event) => updateDraft(field, event.currentTarget.value)}
                placeholder={`${TEXT_FIELD_LABELS.youroku[field]}を入力`}
                spellCheck="false"
              />
              {oversizedField === field ? <p id={`youroku-${field}-error`} className="form-message form-message--error" role="alert">{TEXT_FIELD_LABELS.youroku[field]}は{YOUROKU_TEXT_MAX_LENGTH}文字までです。引き継ぐ内容を短くしてください。</p> : null}
            </div>
          ))}

          <ComposeCopyStatus state={draftCopy.state} message={(state) => textCopyMessage(state, TEXT_FIELD_LABELS.youroku[state.field])} />
        </section>}

        <ComposeSubmitCard
          featureId="youroku"
          heading="指導要録の生成"
          headingRef={unpublishedShown ? undefined : confirmedTitleRef}
          headingFocusable
          note="文案・注意点・修正候補を一度に生成します。人の確認前は下書きです。現在の3欄を引き継ぐと、保存済みの編集内容も次の下書きに保持します。"
          icon="write"
          buttonLabel={generation.busy ? "実行結果を確認中…" : generation.runId === null ? "指導要録を生成" : "指導要録を再生成"}
          canGenerate={check.phase === "confirmed" && canGenerate}
          trigger={{ type: "button", onPress: () => void generate() }}
        >
          <label className="youroku-inherit-choice"><input type="checkbox" checked={keepEditing} disabled={generation.busy || generation.state.kind === "observation_failed"} onChange={(event) => { setKeepEditing(event.target.checked); setOversizedField(null); }} />現在の3欄を次の生成に引き継ぐ</label>
          {check.phase !== "input" ? <button className="compose-copy" type="button" disabled={generation.busy} onClick={backToInput}>入力に戻る</button> : null}
        </ComposeSubmitCard>
      </form>
      <AcceptanceReleaseDialog featureId="youroku" confirmation={confirmation} locked={recovering || !persistent.draftReplaceable}
        onReleased={() => { if (persistent.pendingAttempt !== null) persistent.cancelPreparation(persistent.pendingAttempt); }} />
      {leaveDialog}
    </>
  );
}
