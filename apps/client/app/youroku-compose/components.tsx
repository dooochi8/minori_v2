import { useMemo, useRef, useState } from "react";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useUnmount } from "../platform/use-unmount.js";

import { TEXT_FIELD_LABELS, YOUROKU_GRADES, YOUROKU_OUTPUT_FIELDS, parseYourokuInput, yourokuInputToWire, YOUROKU_TEXT_MAX_LENGTH, type YourokuInputField, type YourokuOutputField } from "@minori/contracts";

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
import { createYourokuCopyController, createYourokuEditorState, presentYourokuRun, reduceYourokuEditor, yourokuAccessDenied, yourokuEditingDraft, yourokuOversizedField } from "./model";
import { PersistentTextEditor } from "../shared-form/persistent-editor";
import { manualKeptInDraft, useGeneratedMaterials } from "../shared-form/generated-materials";
import { useYourokuPersistentDraft } from "./editor";
import { textSuspensionMessage, useTextGeneration, type TextRunReceipt } from "../text-generation/hooks";
import { TextRequestRejectionRegion } from "../text-generation/request-rejection";
import { textSubmissionKeptInput } from "../text-generation/submission";
import { useYourokuNavigationGuard, yourokuLeaveDialogCopy } from "./navigation-guard";
import { createYourokuCheckState, reduceYourokuCheck } from "./phases";
import { PassingStatus } from "../passing-status";

const YOUROKU_FIELD_IDS: Readonly<Record<ComposeScreenField<YourokuInputField>, string>> = {
  grade: "youroku-grade",
  episode: "youroku-episode",
  prior_record: "youroku-prior-record",
};


type CopyState =
  | Readonly<{ field: YourokuOutputField; kind: "success" }>
  | Readonly<{ field: YourokuOutputField; kind: "empty" | "unsupported" | "failed" }>;

function copyStateMessage(state: CopyState | null): string | null {
  if (state === null) return null;
  const label = TEXT_FIELD_LABELS.youroku[state.field];
  if (state.kind === "success") return `${label}をコピーしました。`;
  if (state.kind === "empty") return `${label}にコピーする内容がありません。`;
  if (state.kind === "unsupported") return "このブラウザではコピー機能を利用できません。内容を選択してコピーしてください。";
  return "コピーできませんでした。ブラウザの権限を確認してください。";
}

export function YourokuComposeForm({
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
  const [grade, setGrade] = useState("");
  const [episode, setEpisode] = useState("");
  const [priorRecord, setPriorRecord] = useState("");
  const [editor, setEditor] = useState(createYourokuEditorState);
  const [accessLost, setAccessLost] = useState(false);
  const [keepEditing, setKeepEditing] = useState(true);
  const draft = yourokuEditingDraft(editor);
  const [oversizedField, setOversizedField] = useState<YourokuOutputField | null>(null);
  const [copyState, setCopyState] = useState<CopyState | null>(null);
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const recoveryBusy = useRef(false);
  const [recovering, setRecovering] = useState(false);
  const [discardAcknowledged, setDiscardAcknowledged] = useState(false);
  const [discardFailed, setDiscardFailed] = useState(false);
  const [check, setCheck] = useState(createYourokuCheckState);
  const { privacyTitleRef, confirmedTitleRef, backToInput } = useComposeCheckFocus(check, {
    fieldIds: YOUROKU_FIELD_IDS,
    firstField: "grade",
    back: () => setCheck((current) => reduceYourokuCheck(current, { type: "back" })),
  });
  const copyControllerRef = useRef<ReturnType<typeof createYourokuCopyController> | null>(null);
  const generation = useTextGeneration({
    featureId: "youroku",
    organizationId: gardenState.selectedGardenId,
    gardenStop: gardenFeatureStop(selectedGarden(gardenState), "youroku"),
    onGardenStopped: onRecheckGardens,
    userId,
    requestRejection: "keep_input",
    onUnauthorized: () => {
      copyControllerRef.current?.invalidate();
      setAccessLost(true);
      onUnauthorized();
    },
  });
  const result = useMemo(() => presentYourokuRun(generation.state), [generation.state]);
  const persistent = useYourokuPersistentDraft(generation.client, generation.runId, generation.state, result, editor.edits);
  const accessDenied = accessLost || yourokuAccessDenied(generation.state);
  const terminal = generation.state.kind === "ready" && ["succeeded", "failed", "cancelled"].includes(generation.state.run.status) && generation.state.run.outcome !== null;
  const canGenerate = persistent.ready && generation.available && !generation.busy && (generation.state.kind === "idle" || terminal);
  const unavailableCopy = check.phase === "confirmed" && generation.availability !== "available" && !generation.busy ? textUnavailableCopy(generation.availability) : null;
  const unpublishedShown = unavailableCopy !== null;
  const submission = generation.state.kind === "idle" || generation.state.kind === "ready" ? generation.state.submission : undefined;
  const materials = useGeneratedMaterials({ grade, episode, priorRecord });
  const navigationLocked = !persistent.navigationReady || recovering;
  const navigation = useYourokuNavigationGuard({
    locked: navigationLocked,
    canLeave: () => !recoveryBusy.current && persistent.canNavigate(),
    hasUnsavedWork: !accessDenied && (persistent.unsaved || materials.differFromSavedDraft(persistent.savedDraftRunId) || !manualKeptInDraft(draft, persistent.savedDraft, YOUROKU_OUTPUT_FIELDS)),
    selectedGardenId: gardenState.selectedGardenId,
    allowRunChange: persistent.allowRunChange,
    onSelectGarden,
    onDiscard: discardInputs,
  });

  useUnmount(() => copyControllerRef.current?.invalidate());

  useKeyedSubscription(accessDenied ? "denied" : "allowed", () => {
    if (accessDenied) copyControllerRef.current?.invalidate();
  });

  async function generate() {
    if (check.phase !== "confirmed" || !canGenerate || accessDenied) return;
    const parsed = parseYourokuInput({ grade, episode, prior_record: priorRecord });
    if (parsed.kind === "rejected") return;
    const oversized = keepEditing && persistent.target === null ? yourokuOversizedField(draft) : null;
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
    if (recoveryBusy.current || accessDenied || generation.unknownRecovery !== "confirm" || !persistent.idle()) return;
    recoveryBusy.current = true;
    try {
      setRecovering(true);
      const attempt = persistent.pendingAttempt;
      const submitted = await generation.confirmUnknown();
      if (attempt !== null) persistent.settle(attempt, submitted);
    } finally { recoveryBusy.current = false; setRecovering(false); }
  }

  function discardUnknown() {
    if (recoveryBusy.current || accessDenied || generation.unknownRecovery !== "discard" || !discardAcknowledged || !persistent.idle()) return;
    recoveryBusy.current = true;
    try {
      if (!generation.discardUnknown()) { setDiscardFailed(true); return; }
      if (persistent.pendingAttempt !== null) persistent.cancelPreparation(persistent.pendingAttempt);
      setDiscardAcknowledged(false); setDiscardFailed(false);
    } finally { recoveryBusy.current = false; }
  }

  function retryObservation() {
    if (!persistent.idle()) return;
    const oversized = persistent.inheritsManual && persistent.target === null ? yourokuOversizedField(draft) : null;
    setOversizedField(oversized);
    if (oversized === null) generation.retryObservation();
  }

  function discardInputs() {
    copyControllerRef.current?.invalidate();
    persistent.discard();
    setGrade("");
    setEpisode("");
    setPriorRecord("");
    setEditor(createYourokuEditorState());
    setCheck(createYourokuCheckState());
    setCopyState(null);
    setOversizedField(null);
    setKeepEditing(true);
    setStorageUnavailable(false);
    setDiscardAcknowledged(false); setDiscardFailed(false);
  }

  function editInput(apply: () => void) {
    apply();
    setCheck((current) => reduceYourokuCheck(current, { type: "edit" }));
  }

  async function copyField(field: YourokuOutputField) {
    if (accessDenied) return;
    setCopyState(null);
    const copyController = copyControllerRef.current ?? (copyControllerRef.current = createYourokuCopyController());
    const writer = typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function"
      ? (text: string) => navigator.clipboard.writeText(text)
      : undefined;
    const request = copyController.copy(draft[field], writer);
    const outcome = await request.promise;
    if (!copyController.isCurrent(request.attempt)) return;
    setCopyState({ field, kind: outcome.kind });
  }

  function updateDraft(field: YourokuOutputField, value: string) {
    const copyController = copyControllerRef.current ?? (copyControllerRef.current = createYourokuCopyController());
    copyController.invalidate();
    setCopyState(null);
    setOversizedField(null);
    setEditor((current) => reduceYourokuEditor(current, { type: "edit", field, value }));
  }

  if (accessDenied) {
    return <>
      <GardenSelector state={gardenState} onSelect={onSelectGarden} onRetry={onRefreshGardens} />
      <p className="form-message form-message--error" role="alert">この実行結果を表示できません。園とログイン状態を確認して開き直してください。</p>
    </>;
  }

  return (
    <>
      <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />
      <GardenGenerationBlock gardenState={gardenState} featureId="youroku" onRecheck={onRecheckGardens} />
      <form className="compose-form compose-layout" onSubmit={(event) => event.preventDefault()} noValidate>
        <section className="compose-card" aria-labelledby="youroku-input-title">
          <div className="compose-card__heading">
            <div>
              <h2 id="youroku-input-title">指導要録の材料を入力</h2>
            </div>
            <span className="compose-badge">下書き</span>
          </div>

          <label className="compose-field" htmlFor={YOUROKU_FIELD_IDS.grade}>
            <span>学年 <small>必須</small></span>
            <em>年少以前、年少、年中、年長から選びます。</em>
            <select
              id={YOUROKU_FIELD_IDS.grade}
              value={grade}
              disabled={generation.busy}
              onChange={(event) => editInput(() => setGrade(event.currentTarget.value))}
              required
            >
              <option value="">学年を選ぶ</option>
              {YOUROKU_GRADES.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
          </label>

          <label className="compose-field" htmlFor={YOUROKU_FIELD_IDS.episode}>
            <span>今年のエピソード <small>必須</small></span>
            <em>見た事実だけを書きます。足りないときは、あとで不足として残します。</em>
            <textarea
              id={YOUROKU_FIELD_IDS.episode}
              value={episode}
              disabled={generation.busy}
              onChange={(event) => editInput(() => setEpisode(event.currentTarget.value))}
              placeholder="例：積み木で長い道を作り、隣の友達に通してよいと声をかけた。"
              required
              spellCheck="false"
            />
          </label>

          <label className="compose-field" htmlFor={YOUROKU_FIELD_IDS.prior_record}>
            <span>前年度記録 <small>任意</small></span>
            <em>空欄のときは、昨年との違いを作りません。</em>
            <textarea
              id={YOUROKU_FIELD_IDS.prior_record}
              value={priorRecord}
              disabled={generation.busy}
              onChange={(event) => editInput(() => setPriorRecord(event.currentTarget.value))}
              placeholder="例：去年は積み木を一人で積んで崩していた。"
              spellCheck="false"
            />
          </label>

          <p className="compose-privacy" id="youroku-privacy-note">
            生成前に個人情報と事実を確認してください。生成後の文案と校正は自動保存されます。保存した版は明示的に残せます。入力した材料と生成前の手動編集は、この画面を離れると失われます。ログインが切れたときは安全のため表示を閉じます。個人情報は必要最小限にしてください。人の確認前は下書きです。完成や提出済みにはしません。
          </p>
          {check.error !== null ? <p className="form-message form-message--error" role="alert">{check.error.message}</p> : null}
          {check.phase === "input" ? (
            <div className="compose-check-actions">
              <button
                className="compose-secondary form-primary-button"
                type="button"
                onClick={() => setCheck((current) => reduceYourokuCheck(current, {
                  type: "continue",
                  draft: { grade, episode, priorRecord },
                }))}
              >
                確認へ進む
              </button>
            </div>
          ) : null}
        </section>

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
          <section className="compose-card" role="status" aria-labelledby="youroku-unpublished-title">
            <div className="compose-card__heading">
              <div>
                <h2 ref={confirmedTitleRef} tabIndex={-1} id="youroku-unpublished-title">{unavailableCopy.heading}</h2>
              </div>
            </div>
            <p className="compose-privacy">{unavailableCopy.lead}入力と手動編集を保持しています。人の確認前は下書きです。完成や提出済みにはしません。</p>
            <div className="compose-check-actions">
              <button className="compose-copy" type="button" onClick={backToInput}>
                入力に戻る
              </button>
            </div>
          </section>
        ) : null}

        <div className="compose-layout__result" data-busy={generation.busy || undefined}>
          {generation.generating ? <GenerationProgress label="下書きを作っています" /> : null}
          {result.kind !== "idle" && result.kind !== "completed" ? (
            <p className={result.kind === "failed" || result.kind === "error" ? "form-message form-message--error" : "form-message"} role={result.kind === "failed" || result.kind === "error" ? "alert" : "status"} data-outcome={result.kind}>{result.message}</p>
          ) : null}

          {generation.unknownRecovery === "confirm" ? <section className="compose-card" aria-label="受付不明の確認">
            <p>同じ内容で受付を確認します。新しい生成は開始せず、元の入力と編集内容を保持します。</p>
            <button className="compose-secondary" type="button" disabled={recovering || !persistent.ready} onClick={() => void confirmUnknown()}>同じ内容で受付を確認</button>
          </section> : null}
          {generation.unknownRecovery === "discard" ? <section className="compose-card" aria-label="受付情報の解除">
            <p role="alert">送信した本文がこの画面に残っていないため、受付を確認できません。解除はサーバーの実行を取り消しません。前回が受付済みの場合、もう一度生成すると重複実行になる可能性があります。</p>
            <label className="youroku-discard-choice"><input type="checkbox" checked={discardAcknowledged} disabled={recovering} onChange={(event) => setDiscardAcknowledged(event.target.checked)} />重複実行の可能性を理解しました</label>
            <button className="compose-secondary" type="button" disabled={recovering || !discardAcknowledged || !persistent.ready} onClick={discardUnknown}>受付情報を解除</button>
            {discardFailed ? <p role="alert">端末の受付情報を解除できません。端末の保存状態を確認してください。</p> : null}
          </section> : null}
          {generation.state.kind === "observation_failed" ? <button className="compose-secondary" type="button" disabled={!persistent.ready} onClick={retryObservation}>実行結果を再確認</button> : null}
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
                onUnauthorized={() => { setAccessLost(true); copyControllerRef.current?.invalidate(); onUnauthorized(); }} />
            </fieldset>
          ) : null}
        </div>

        {persistent.target ? null : <section className="compose-card" aria-labelledby="youroku-edit-title">
          <div className="compose-card__heading">
            <div>
              <h2 id="youroku-edit-title">文案と校正を編集</h2>
            </div>
            <span className="compose-badge">未確認</span>
          </div>

          {YOUROKU_OUTPUT_FIELDS.map((field) => (
            <div className="compose-edit-field" key={field}>
              <div className="compose-field__label">
                <label htmlFor={`youroku-${field}`}>{TEXT_FIELD_LABELS.youroku[field]}</label>
                <button className="compose-copy" type="button" onClick={() => void copyField(field)}>
                  <CopyLabel copied={copyState?.kind === "success" && copyState.field === field}>{TEXT_FIELD_LABELS.youroku[field]}をコピー</CopyLabel>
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

          {copyState ? <p className="compose-copy-status" role="status" aria-live="polite"><PassingStatus occurrence={copyState} passing={copyState.kind === "success"}>{copyStateMessage(copyState)}</PassingStatus></p> : null}
        </section>}

        <section className="compose-submit-card" aria-labelledby="youroku-generate-title">
          <div>
            <h2 ref={unpublishedShown ? undefined : confirmedTitleRef} tabIndex={-1} id="youroku-generate-title">指導要録の生成</h2>
            <p id="youroku-generation-note" className="compose-submit-card__note">文案・注意点・修正候補を一度に生成します。人の確認前は下書きです。現在の3欄を引き継ぐと、保存済みの編集内容も次の下書きに保持します。</p>
            <label className="youroku-inherit-choice"><input type="checkbox" checked={keepEditing} disabled={generation.busy || generation.state.kind === "observation_failed"} onChange={(event) => { setKeepEditing(event.target.checked); setOversizedField(null); }} />現在の3欄を次の生成に引き継ぐ</label>
            {check.phase !== "input" ? <button className="compose-copy" type="button" disabled={generation.busy} onClick={backToInput}>入力に戻る</button> : null}
          </div>
          <button className="compose-generate form-primary-button" type="button" onClick={() => void generate()} disabled={check.phase !== "confirmed" || !canGenerate} aria-describedby="youroku-generation-note">
            {generation.busy ? "実行結果を確認中…" : generation.runId === null ? "指導要録を生成" : "指導要録を再生成"}
          </button>
        </section>
      </form>
      <ComposeLeaveDialog {...yourokuLeaveDialogCopy} locked={navigationLocked} destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} />
    </>
  );
}
