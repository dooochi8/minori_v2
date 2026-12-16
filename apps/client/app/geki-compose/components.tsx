import { useCallback, useMemo, useRef, useState } from "react";
import { AI_FEATURE_SUSPENDED_MESSAGE, GEKI_GRADES, GEKI_SCRIPT_LENGTHS, GEKI_SECTION_LABELS, gekiInputToWire, gekiScriptText, gekiSectionText } from "@minori/contracts";

import { ComposeLeaveDialog } from "../compose-leave-guard";
import { GardenSelector } from "../garden-selector";
import type { GardenState } from "../garden-model";
import { useIsMounted } from "../platform/use-is-mounted.js";
import { useLatest } from "../platform/use-latest.js";
import { useUnmount } from "../platform/use-unmount.js";
import { textRunAccessDenied, textSuspensionMessage, useGekiGeneration, type TextRunReceipt, type TextSubmissionResult } from "../text-generation/hooks";
import { textRunAcceptedPush, type TextRunLocation } from "../text-generation/navigation";
import { gekiEditorFor, gekiHasUnsavedWork, gekiRunView } from "./model";
import { gekiLeaveDialogCopy, useGekiNavigationGuard } from "./navigation-guard";
import { checkGekiInput, createGekiCheckState, createGekiInputDraft, reduceGekiCheck, type GekiCheckAction, type GekiCheckState, type GekiInputDraft } from "./phases";
import { GekiRecoveryDialog } from "./recovery-dialog";
import { editGeki, gekiScriptFromDraft, gekiScriptNotices, type GekiEdit, type GekiEditor } from "./script";
import { GekiScriptEditor, type GekiCopyTarget } from "./script-editor";

type CopyOutcome = "success" | "empty" | "unsupported" | "failed";

function copyMessage(target: GekiCopyTarget, outcome: CopyOutcome): string {
  const label = target === "all" ? "台本全体" : GEKI_SECTION_LABELS[target];
  if (outcome === "success") return `${label}をコピーしました。`;
  if (outcome === "empty") return `${label}にコピーする内容がありません。`;
  if (outcome === "unsupported") return "このブラウザではコピー機能を利用できません。内容を選択してコピーしてください。";
  return "コピーできませんでした。ブラウザの権限を確認してください。";
}

async function writeClipboard(text: string): Promise<CopyOutcome> {
  if (text.trim().length === 0) return "empty";
  if (typeof navigator === "undefined" || !navigator.clipboard || typeof navigator.clipboard.writeText !== "function") return "unsupported";
  try {
    await navigator.clipboard.writeText(text);
    return "success";
  } catch {
    return "failed";
  }
}

function GekiInputCard({ input, check, disabled, onEdit, onCheck }: {
  readonly input: GekiInputDraft;
  readonly check: GekiCheckState;
  readonly disabled: boolean;
  readonly onEdit: (field: keyof GekiInputDraft, value: string) => void;
  readonly onCheck: (action: GekiCheckAction) => void;
}) {
  return (
    <section className="geki-compose-card" aria-labelledby="geki-input-title">
      <div className="geki-compose-card__heading">
        <h2 id="geki-input-title">劇の条件を入力</h2>
        <span className="geki-compose-badge">下書き</span>
      </div>

      <div className="geki-compose-options">
        <label className="geki-compose-field" htmlFor="geki-grade">
          <span>学年 <small>必須</small></span>
          <select id="geki-grade" disabled={disabled} value={input.grade} onChange={(event) => onEdit("grade", event.currentTarget.value)} required>
            <option value="">選んでください</option>
            {GEKI_GRADES.map((grade) => <option key={grade} value={grade}>{grade}</option>)}
          </select>
        </label>
        <label className="geki-compose-field" htmlFor="geki-children-count">
          <span>子どもの人数 <small>必須</small></span>
          <em>1〜40人。配役の合計をこの人数に合わせます。</em>
          <input id="geki-children-count" type="text" inputMode="numeric" disabled={disabled} value={input.childrenCount} onChange={(event) => onEdit("childrenCount", event.currentTarget.value)} placeholder="例：12" required />
        </label>
        <label className="geki-compose-field" htmlFor="geki-script-length">
          <span>台本の長さ <small>必須</small></span>
          <select id="geki-script-length" disabled={disabled} value={input.scriptLength} onChange={(event) => onEdit("scriptLength", event.currentTarget.value)} required>
            <option value="">選んでください</option>
            {GEKI_SCRIPT_LENGTHS.map((length) => <option key={length} value={length}>{length}</option>)}
          </select>
        </label>
      </div>

      <label className="geki-compose-field" htmlFor="geki-theme">
        <span>物語のテーマ <small>必須</small></span>
        <em>作品名を書いても、原作のセリフや歌詞は写さず独自の展開にします。</em>
        <textarea id="geki-theme" disabled={disabled} value={input.theme} onChange={(event) => onEdit("theme", event.currentTarget.value)} placeholder="例：森のどうぶつのおまつり" required spellCheck="false" />
      </label>
      <label className="geki-compose-field" htmlFor="geki-cast-request">
        <span>配役の希望 <small className="geki-compose-optional">任意</small></span>
        <textarea id="geki-cast-request" disabled={disabled} value={input.castRequest} onChange={(event) => onEdit("castRequest", event.currentTarget.value)} placeholder="例：うさぎをやりたい子が多い" spellCheck="false" />
      </label>
      <label className="geki-compose-field" htmlFor="geki-notes">
        <span>補足 <small className="geki-compose-optional">任意</small></span>
        <textarea id="geki-notes" disabled={disabled} value={input.notes} onChange={(event) => onEdit("notes", event.currentTarget.value)} placeholder="例：最後にみんなで歌いたい" spellCheck="false" />
      </label>

      <p className="geki-compose-privacy">生成ボタンを押すと入力内容を送信します。劇脚本の下書きはまだ保存されないため、画面移動・園切替の前に必要な内容をコピーしてください。子どもの名前など個人情報は書かないでください。</p>
      {check.error !== null ? <p className="form-message form-message--error" role="alert">{check.error}</p> : null}
      {check.phase === "input" ? (
        <div className="geki-compose-actions">
          <button className="geki-compose-primary form-primary-button" type="button" onClick={() => onCheck({ type: "continue", draft: input })}>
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
}: {
  readonly gardenState: Extract<GardenState, { readonly kind: "ready" }>;
  readonly userId: string;
  readonly onUnauthorized: () => void;
  readonly onSelectGarden: (gardenId: string) => void;
  readonly onRefreshGardens: () => void;
}) {
  const [input, setInput] = useState<GekiInputDraft>(createGekiInputDraft);
  const [check, setCheck] = useState(createGekiCheckState);
  const [edits, setEdits] = useState<GekiEditor | null>(null);
  const [launching, setLaunching] = useState(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [discardRecoveryOpen, setDiscardRecoveryOpen] = useState(false);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const copyAttempt = useRef(0);
  const acceptedRunId = useRef<string | null>(null);
  const isMounted = useIsMounted();

  function resetAll() {
    copyAttempt.current += 1;
    acceptedRunId.current = null;
    setInput(createGekiInputDraft());
    setCheck(createGekiCheckState());
    setEdits(null);
    setLaunching(false);
    setSubmissionError(null);
    setDiscardRecoveryOpen(false);
    setCopyStatus(null);
  }

  const generation = useGekiGeneration({
    featureId: "geki",
    organizationId: gardenState.selectedGardenId,
    userId,
    onUnauthorized,
    onRunError: (reason) => { if (textRunAccessDenied(reason)) resetAll(); },
  });
  const view = useMemo(() => gekiRunView(generation.state), [generation.state]);
  const editor = useMemo(() => gekiEditorFor(view, edits), [view, edits]);
  const generatedScript = useMemo(() => (view.kind === "draft" ? gekiScriptFromDraft(view.draft).script : null), [view]);
  const live = useLatest({ runId: generation.runId });

  const isPlannedRunPush = useCallback((current: TextRunLocation, next: TextRunLocation) => textRunAcceptedPush(acceptedRunId.current, current, next), []);
  const navigation = useGekiNavigationGuard({
    hasInput: view.kind !== "access_denied" && gekiHasUnsavedWork(input, editor, launching),
    selectedGardenId: gardenState.selectedGardenId,
    onSelectGarden,
    isPlannedRunPush,
    onDiscard: resetAll,
  });

  useUnmount(() => { copyAttempt.current += 1; });

  const checkedInput = checkGekiInput(input);
  const childrenCount = checkedInput.kind === "accepted" ? checkedInput.value.childrenCount : null;
  const busy = generation.busy || launching;
  const canGenerate = generation.available && check.phase === "confirmed" && !busy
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
      setCheck({ phase: "input", error: checked.message });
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

  function edit(change: GekiEdit) {
    if (editor === null) return;
    copyAttempt.current += 1;
    setCopyStatus(null);
    setEdits(editGeki(editor, change));
  }

  async function copy(target: GekiCopyTarget) {
    if (editor === null) return;
    const attempt = copyAttempt.current + 1;
    copyAttempt.current = attempt;
    setCopyStatus(null);
    const outcome = await writeClipboard(target === "all" ? gekiScriptText(editor.script) : gekiSectionText(editor.script, target));
    if (copyAttempt.current === attempt) setCopyStatus(copyMessage(target, outcome));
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
      <form className="geki-compose-form" onSubmit={(event) => { event.preventDefault(); void generate(); }} noValidate>
        <GekiInputCard input={input} check={check} disabled={busy} onEdit={editInput} onCheck={(action) => setCheck((current) => reduceGekiCheck(current, action))} />

        {check.phase === "privacy" ? (
          <section className="geki-compose-card" aria-labelledby="geki-privacy-title">
            <h2 id="geki-privacy-title">個人情報の確認</h2>
            <p className="geki-compose-privacy">入力に子どもの名前など不要な個人情報が含まれていないか確認してください。確認後、生成ボタンを押すと入力した条件を送信します。</p>
            <div className="geki-compose-actions">
              <button className="geki-compose-primary form-primary-button" type="button" onClick={() => setCheck((current) => reduceGekiCheck(current, { type: "confirm" }))}>
                確認して続ける
              </button>
              <button className="geki-compose-secondary" type="button" onClick={() => setCheck((current) => reduceGekiCheck(current, { type: "back" }))}>
                入力に戻る
              </button>
            </div>
          </section>
        ) : null}

        {check.phase === "confirmed" ? (
          <section className="geki-compose-card" role="status" aria-labelledby="geki-confirmed-title">
            <h2 id="geki-confirmed-title">入力を確認しました</h2>
            <p className="geki-compose-privacy">{generation.available ? "生成ボタンから台本の下書きを作れます。内容の確認や修正は人が行います。" : generation.suspended ? `${AI_FEATURE_SUSPENDED_MESSAGE}生成は始まりません。` : "この機能はまだ公開されていません。生成は始まりません。"}</p>
            <button className="geki-compose-secondary" type="button" disabled={busy} onClick={() => setCheck((current) => reduceGekiCheck(current, { type: "back" }))}>
              入力に戻る
            </button>
          </section>
        ) : null}

        {view.kind !== "idle" ? (
          <section className={`geki-compose-card geki-compose-notice${failedView ? " geki-compose-notice--error" : ""}`} aria-labelledby="geki-result-title" aria-busy={busy}>
            <h2 id="geki-result-title">生成結果</h2>
            <p role={failedView ? "alert" : "status"}>{view.message}</p>
            {generation.state.kind === "acceptance_unknown" ? <>
              {generation.unknownRecovery === "confirm" ? <button className="geki-compose-secondary" type="button" disabled={launching} onClick={() => { void confirmUnknown(); }}>受付状況を確認</button> : null}
              {generation.unknownRecovery === "discard" ? <><p>前回の送信本文がこの画面に残っていないため、受付状況を確認できません。</p><button className="geki-compose-secondary" type="button" onClick={() => setDiscardRecoveryOpen(true)}>受付不明を解除</button></> : null}
            </> : null}
            {view.kind === "observation_failed" ? <button className="geki-compose-secondary" type="button" onClick={generation.retryObservation}>実行状況を再確認</button> : null}
            {view.kind === "draft" ? (
              <>
                {view.settlementPending ? <p className="geki-compose-warning">生成結果は取得済みです。利用分の精算は確認中です。</p> : null}
                {generatedScript !== null ? (
                  <details>
                    <summary>AIが生成したままの台本</summary>
                    <pre>{gekiScriptText(generatedScript)}</pre>
                  </details>
                ) : null}
              </>
            ) : null}
          </section>
        ) : null}

        {editor !== null ? (
          <GekiScriptEditor script={editor.script} disabled={busy} notices={gekiScriptNotices(editor.script, childrenCount)} copyStatus={copyStatus} onEdit={edit} onCopy={(target) => { void copy(target); }} />
        ) : null}

        <section className="geki-compose-submit" aria-labelledby="geki-generate-title">
          <div>
            <h2 id="geki-generate-title">劇脚本の生成</h2>
            <p id="geki-generation-note">確認した条件を送信します。再生成すると、新しい下書きで台本の編集内容を置き換えます。</p>
          </div>
          {submission?.kind === "quota_rejected" ? <p className="form-message form-message--error" role="alert">{submission.retry === "explicit"
            ? "利用枠を超えています。入力と編集内容は保持しています。利用枠を確認してから、生成ボタンで再試行してください。"
            : "利用枠を超えています。送信情報を消去できないため、再送を止めています。入力と編集内容は保持しています。"}</p> : null}
          {submission?.kind === "suspended_rejected" ? <p className="form-message form-message--error" role="alert">{textSuspensionMessage(submission)}</p> : null}
          {submissionError !== null ? <p className="form-message form-message--error" role="alert">{submissionError}</p> : null}
          <button className="geki-compose-primary form-primary-button" type="submit" disabled={!canGenerate} aria-disabled={!canGenerate} aria-describedby="geki-generation-note">
            {busy ? "生成状況を確認中…" : generation.runId === null ? "劇脚本を生成" : "劇脚本を再生成"}
          </button>
        </section>
      </form>
      {discardRecoveryOpen && generation.unknownRecovery === "discard" ? <GekiRecoveryDialog onStay={() => setDiscardRecoveryOpen(false)} onDiscard={discardUnknown} error={submissionError} /> : null}
      {navigation.pending !== null ? <ComposeLeaveDialog {...gekiLeaveDialogCopy} destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} /> : null}
    </>
  );
}
