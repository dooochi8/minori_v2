import { useCallback, useRef, useState } from "react";
import { GEKI_GRADES, GEKI_SCRIPT_LENGTHS, GEKI_STAGING_FIELDS, gekiInputToWire } from "@minori/contracts";

import { GardenSelector } from "../garden-selector";
import type { GardenState } from "../garden-model";
import { useIsMounted } from "../platform/use-is-mounted.js";
import { useLatest } from "../platform/use-latest.js";
import { useUnmount } from "../platform/use-unmount.js";
import { createTextRunClient } from "../text-generation/client";
import { useTextRunGeneration, type TextRunReceipt, type TextSubmissionResult } from "../text-generation/hooks";
import {
  editGeki,
  gekiAcceptedRunPush,
  gekiAccessDeniedReason,
  gekiCastingNotices,
  gekiEditorFromDraft,
  gekiRunView,
  gekiScriptText,
  gekiSectionText,
  GEKI_SECTION_LABELS,
  GEKI_STAGING_LABELS,
  type GekiEdit,
  type GekiEditor,
  type GekiSection,
} from "./model";
import { GekiLeaveDialog, GekiRecoveryDialog, useGekiNavigationGuard } from "./navigation-guard";
import { checkGekiInput, createGekiCheckState, createGekiInputDraft, reduceGekiCheck, type GekiInputDraft } from "./phases";

type CopyTarget = GekiSection | "all";
type CopyOutcome = "success" | "empty" | "unsupported" | "failed";

function copyTargetLabel(target: CopyTarget): string {
  return target === "all" ? "台本全体" : GEKI_SECTION_LABELS[target];
}

function copyMessage(target: CopyTarget, outcome: CopyOutcome): string {
  const label = copyTargetLabel(target);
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
  const [editor, setEditor] = useState<GekiEditor | null>(null);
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
    setEditor(null);
    setLaunching(false);
    setSubmissionError(null);
    setDiscardRecoveryOpen(false);
    setCopyStatus(null);
  }

  const generation = useTextRunGeneration({
    featureId: "geki",
    organizationId: gardenState.selectedGardenId,
    userId,
    onUnauthorized,
    createClient: createTextRunClient,
    onRunError: (reason) => { if (gekiAccessDeniedReason(reason)) resetAll(); },
  });
  const view = gekiRunView(generation.state);
  const accessDenied = generation.state.kind === "error" && gekiAccessDeniedReason(generation.state.reason);
  if (view.kind === "draft" && editor?.runId !== view.runId) setEditor(gekiEditorFromDraft(view.runId, view.draft));
  const live = useLatest({ runId: generation.runId });

  const isPlannedRunPush = useCallback((current: { pathname: string; search: string }, next: { pathname: string; search: string }) => (
    gekiAcceptedRunPush(acceptedRunId.current, current, next)
  ), []);
  const navigation = useGekiNavigationGuard({
    hasInput: !accessDenied && (launching || editor?.edited === true || Object.values(input).some((value) => value.length > 0)),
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
    copyAttempt.current += 1;
    setCopyStatus(null);
    setEditor((current) => (current === null ? current : editGeki(current, change)));
  }

  async function copy(target: CopyTarget) {
    if (editor === null) return;
    const attempt = copyAttempt.current + 1;
    copyAttempt.current = attempt;
    setCopyStatus(null);
    const outcome = await writeClipboard(target === "all" ? gekiScriptText(editor.draft) : gekiSectionText(editor.draft, target));
    if (copyAttempt.current === attempt) setCopyStatus(copyMessage(target, outcome));
  }

  const submission = generation.state.kind === "idle" || generation.state.kind === "ready" ? generation.state.submission : undefined;

  if (accessDenied) {
    return (
      <>
        <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />
        <p className="form-message form-message--error" role="alert">{view.message}</p>
      </>
    );
  }

  const draft = editor?.draft ?? null;
  const notices = draft === null ? [] : gekiCastingNotices(draft, childrenCount);
  const roleOptions = draft === null ? [] : [...new Set(draft.cast.map((row) => row.role.trim()).filter((role) => role.length > 0))];
  const failedView = view.kind === "error" || view.kind === "failed";

  return (
    <>
      <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />
      <form className="geki-compose-form" onSubmit={(event) => { event.preventDefault(); void generate(); }} noValidate>
        <section className="geki-compose-card" aria-labelledby="geki-input-title">
          <div className="geki-compose-card__heading">
            <h2 id="geki-input-title">劇の条件を入力</h2>
            <span className="geki-compose-badge">下書き</span>
          </div>

          <div className="geki-compose-options">
            <label className="geki-compose-field" htmlFor="geki-grade">
              <span>学年 <small>必須</small></span>
              <select id="geki-grade" disabled={busy} value={input.grade} onChange={(event) => editInput("grade", event.currentTarget.value)} required>
                <option value="">選んでください</option>
                {GEKI_GRADES.map((grade) => <option key={grade} value={grade}>{grade}</option>)}
              </select>
            </label>
            <label className="geki-compose-field" htmlFor="geki-children-count">
              <span>子どもの人数 <small>必須</small></span>
              <em>1〜40人。配役の合計をこの人数に合わせます。</em>
              <input id="geki-children-count" type="text" inputMode="numeric" disabled={busy} value={input.childrenCount} onChange={(event) => editInput("childrenCount", event.currentTarget.value)} placeholder="例：12" required />
            </label>
            <label className="geki-compose-field" htmlFor="geki-script-length">
              <span>台本の長さ <small>必須</small></span>
              <select id="geki-script-length" disabled={busy} value={input.scriptLength} onChange={(event) => editInput("scriptLength", event.currentTarget.value)} required>
                <option value="">選んでください</option>
                {GEKI_SCRIPT_LENGTHS.map((length) => <option key={length} value={length}>{length}</option>)}
              </select>
            </label>
          </div>

          <label className="geki-compose-field" htmlFor="geki-theme">
            <span>物語のテーマ <small>必須</small></span>
            <em>作品名を書いても、原作のセリフや歌詞は写さず独自の展開にします。</em>
            <textarea id="geki-theme" disabled={busy} value={input.theme} onChange={(event) => editInput("theme", event.currentTarget.value)} placeholder="例：森のどうぶつのおまつり" required spellCheck="false" />
          </label>
          <label className="geki-compose-field" htmlFor="geki-cast-request">
            <span>配役の希望 <small className="geki-compose-optional">任意</small></span>
            <textarea id="geki-cast-request" disabled={busy} value={input.castRequest} onChange={(event) => editInput("castRequest", event.currentTarget.value)} placeholder="例：うさぎをやりたい子が多い" spellCheck="false" />
          </label>
          <label className="geki-compose-field" htmlFor="geki-notes">
            <span>補足 <small className="geki-compose-optional">任意</small></span>
            <textarea id="geki-notes" disabled={busy} value={input.notes} onChange={(event) => editInput("notes", event.currentTarget.value)} placeholder="例：最後にみんなで歌いたい" spellCheck="false" />
          </label>

          <p className="geki-compose-privacy">生成ボタンを押すと入力内容を送信します。劇脚本の下書きはまだ保存されないため、画面移動・園切替の前に必要な内容をコピーしてください。子どもの名前など個人情報は書かないでください。</p>
          {check.error !== null ? <p className="form-message form-message--error" role="alert">{check.error}</p> : null}
          {check.phase === "input" ? (
            <div className="geki-compose-actions">
              <button className="geki-compose-primary form-primary-button" type="button" onClick={() => setCheck((current) => reduceGekiCheck(current, { type: "continue", draft: input }))}>
                確認へ進む
              </button>
            </div>
          ) : null}
        </section>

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
            <p className="geki-compose-privacy">{generation.available ? "生成ボタンから台本の下書きを作れます。内容の確認や修正は人が行います。" : "この機能はまだ公開されていません。生成は始まりません。"}</p>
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
                <details>
                  <summary>AIが生成した原文</summary>
                  <pre>{gekiScriptText(gekiEditorFromDraft(view.runId, view.draft).draft)}</pre>
                </details>
              </>
            ) : null}
          </section>
        ) : null}

        {draft !== null ? (
          <fieldset className="geki-compose-card geki-compose-editor" disabled={busy} aria-labelledby="geki-edit-title">
            <div className="geki-compose-card__heading">
              <h2 id="geki-edit-title">台本を編集</h2>
              <button className="geki-compose-secondary" type="button" onClick={() => void copy("all")}>台本全体をコピー</button>
            </div>

            <div className="geki-compose-section">
              <div className="geki-compose-section__heading">
                <label htmlFor="geki-title">{GEKI_SECTION_LABELS.title}</label>
                <button className="geki-compose-secondary" type="button" onClick={() => void copy("title")}>{GEKI_SECTION_LABELS.title}をコピー</button>
              </div>
              <input id="geki-title" type="text" value={draft.title} onChange={(event) => edit({ type: "title", value: event.currentTarget.value })} />
            </div>

            <div className="geki-compose-section">
              <div className="geki-compose-section__heading">
                <label htmlFor="geki-synopsis">{GEKI_SECTION_LABELS.synopsis}</label>
                <button className="geki-compose-secondary" type="button" onClick={() => void copy("synopsis")}>{GEKI_SECTION_LABELS.synopsis}をコピー</button>
              </div>
              <textarea id="geki-synopsis" value={draft.synopsis} onChange={(event) => edit({ type: "synopsis", value: event.currentTarget.value })} spellCheck="false" />
            </div>

            <section className="geki-compose-section" aria-labelledby="geki-cast-title">
              <div className="geki-compose-section__heading">
                <h3 id="geki-cast-title">{GEKI_SECTION_LABELS.cast}</h3>
                <button className="geki-compose-secondary" type="button" onClick={() => void copy("cast")}>{GEKI_SECTION_LABELS.cast}をコピー</button>
              </div>
              <ol className="geki-compose-rows">
                {draft.cast.map((row, index) => (
                  <li className="geki-compose-row" key={index}>
                    <div className="geki-compose-row__pair">
                      <label className="geki-compose-mini">
                        <span>役名</span>
                        <input type="text" value={row.role} onChange={(event) => edit({ type: "cast", index, field: "role", value: event.currentTarget.value })} />
                      </label>
                      <label className="geki-compose-mini geki-compose-mini--count">
                        <span>人数</span>
                        <input type="text" inputMode="numeric" value={row.count} onChange={(event) => edit({ type: "cast", index, field: "count", value: event.currentTarget.value })} />
                      </label>
                    </div>
                    <label className="geki-compose-mini">
                      <span>役の説明</span>
                      <textarea value={row.description} onChange={(event) => edit({ type: "cast", index, field: "description", value: event.currentTarget.value })} spellCheck="false" />
                    </label>
                    <button className="geki-compose-remove" type="button" disabled={draft.cast.length <= 1} onClick={() => edit({ type: "remove_cast", index })}>この役を外す</button>
                  </li>
                ))}
              </ol>
              <button className="geki-compose-secondary" type="button" onClick={() => edit({ type: "add_cast" })}>役を足す</button>
            </section>

            <section className="geki-compose-section" aria-labelledby="geki-scenes-title">
              <div className="geki-compose-section__heading">
                <h3 id="geki-scenes-title">{GEKI_SECTION_LABELS.scenes}</h3>
                <button className="geki-compose-secondary" type="button" onClick={() => void copy("scenes")}>{GEKI_SECTION_LABELS.scenes}をコピー</button>
              </div>
              <datalist id="geki-role-options">
                {roleOptions.map((role) => <option key={role} value={role} />)}
              </datalist>
              <ol className="geki-compose-rows">
                {draft.scenes.map((scene, sceneIndex) => (
                  <li className="geki-compose-row" key={sceneIndex}>
                    <h4>場面{sceneIndex + 1}</h4>
                    <label className="geki-compose-mini">
                      <span>ナレーション</span>
                      <textarea value={scene.narration} onChange={(event) => edit({ type: "narration", scene: sceneIndex, value: event.currentTarget.value })} spellCheck="false" />
                    </label>
                    <ol className="geki-compose-lines">
                      {scene.lines.map((line, lineIndex) => (
                        <li className="geki-compose-line" key={lineIndex}>
                          <label className="geki-compose-mini geki-compose-mini--role">
                            <span>役名</span>
                            <input type="text" list="geki-role-options" value={line.role} onChange={(event) => edit({ type: "line", scene: sceneIndex, line: lineIndex, field: "role", value: event.currentTarget.value })} />
                          </label>
                          <label className="geki-compose-mini">
                            <span>セリフ</span>
                            <textarea value={line.text} onChange={(event) => edit({ type: "line", scene: sceneIndex, line: lineIndex, field: "text", value: event.currentTarget.value })} spellCheck="false" />
                          </label>
                          <button className="geki-compose-remove" type="button" disabled={scene.lines.length <= 1} onClick={() => edit({ type: "remove_line", scene: sceneIndex, line: lineIndex })}>このセリフを消す</button>
                        </li>
                      ))}
                    </ol>
                    <div className="geki-compose-actions">
                      <button className="geki-compose-secondary" type="button" onClick={() => edit({ type: "add_line", scene: sceneIndex })}>セリフを足す</button>
                      <button className="geki-compose-remove" type="button" disabled={draft.scenes.length <= 1} onClick={() => edit({ type: "remove_scene", scene: sceneIndex })}>この場面を消す</button>
                    </div>
                  </li>
                ))}
              </ol>
              <button className="geki-compose-secondary" type="button" onClick={() => edit({ type: "add_scene" })}>場面を足す</button>
            </section>

            <section className="geki-compose-section" aria-labelledby="geki-staging-title">
              <div className="geki-compose-section__heading">
                <h3 id="geki-staging-title">{GEKI_SECTION_LABELS.staging_notes}</h3>
                <button className="geki-compose-secondary" type="button" onClick={() => void copy("staging_notes")}>{GEKI_SECTION_LABELS.staging_notes}をコピー</button>
              </div>
              {GEKI_STAGING_FIELDS.map((field) => (
                <label className="geki-compose-mini" key={field}>
                  <span>{GEKI_STAGING_LABELS[field]}</span>
                  <textarea value={draft.staging_notes[field]} onChange={(event) => edit({ type: "staging", field, value: event.currentTarget.value })} spellCheck="false" />
                </label>
              ))}
            </section>

            {notices.length > 0 ? (
              <div className="geki-compose-notices" role="status">
                <p>配役と台本を確認してください。</p>
                <ul>{notices.map((notice) => <li key={notice}>{notice}</li>)}</ul>
              </div>
            ) : null}
            <p className="geki-compose-privacy">編集内容はこの画面にだけあり、まだ保存されません。再読み込みや画面移動で失われます。</p>
            {copyStatus !== null ? <p className="geki-compose-copy-status" role="status" aria-live="polite">{copyStatus}</p> : null}
          </fieldset>
        ) : null}

        <section className="geki-compose-submit" aria-labelledby="geki-generate-title">
          <div>
            <h2 id="geki-generate-title">劇脚本の生成</h2>
            <p id="geki-generation-note">確認した条件を送信します。再生成すると、新しい下書きで台本の編集内容を置き換えます。</p>
          </div>
          {submission?.kind === "quota_rejected" ? <p className="form-message form-message--error" role="alert">{submission.retry === "explicit"
            ? "利用枠を超えています。入力と編集内容は保持しています。利用枠を確認してから、生成ボタンで再試行してください。"
            : "利用枠を超えています。送信情報を消去できないため、再送を止めています。入力と編集内容は保持しています。"}</p> : null}
          {submissionError !== null ? <p className="form-message form-message--error" role="alert">{submissionError}</p> : null}
          <button className="geki-compose-primary form-primary-button" type="submit" disabled={!canGenerate} aria-disabled={!canGenerate} aria-describedby="geki-generation-note">
            {busy ? "生成状況を確認中…" : generation.runId === null ? "劇脚本を生成" : "劇脚本を再生成"}
          </button>
        </section>
      </form>
      {discardRecoveryOpen && generation.unknownRecovery === "discard" ? <GekiRecoveryDialog onStay={() => setDiscardRecoveryOpen(false)} onDiscard={discardUnknown} error={submissionError} /> : null}
      {navigation.pending !== null ? <GekiLeaveDialog destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} /> : null}
    </>
  );
}
