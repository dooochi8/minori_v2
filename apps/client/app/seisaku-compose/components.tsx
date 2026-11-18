import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useIsMounted } from "../platform/use-is-mounted.js";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useUnmount } from "../platform/use-unmount.js";
import { useLocation } from "react-router";

import { parseSeisakuInput, seisakuInputToWire, SEISAKU_OUTPUT_FIELDS, type SeisakuOutputField } from "@minori/contracts";

import { GardenSelector } from "../garden-selector";
import type { GardenState } from "../garden-model";
import { createSeisakuCopyController } from "./model";
import { useTextGeneration, type TextRunReceipt, type TextSubmissionResult } from "../text-generation/hooks";
import { PersistentTextEditor, useTextEditorTarget, type TextEditorState, type TextEditorTarget } from "../shared-form/persistent-editor";
import { createSeisakuEditor, editSeisakuField, seisakuDraftError, seisakuAccessDenied, seisakuRunView, reduceSeisakuHandoff, seisakuHandoffSeed, seisakuPlannedRunPush, type SeisakuHandoff, type SeisakuHandoffEvent } from "./generation-model";
import { SeisakuLeaveDialog, SeisakuRecoveryDialog, useSeisakuNavigationGuard } from "./navigation-guard";
import { createSeisakuCheckState, reduceSeisakuCheck } from "./phases";

const OUTPUT_LABELS = {
  title: "タイトル",
  materials: "材料",
  preparation: "準備",
  steps: "手順",
  duration: "時間",
  aim: "ねらい",
  safety_notes: "安全注意",
  how_to_play: "遊び方",
  arrangement: "アレンジ",
} as const satisfies Record<SeisakuOutputField, string>;

type CopyState =
  | Readonly<{ field: SeisakuOutputField; kind: "success" }>
  | Readonly<{ field: SeisakuOutputField; kind: "empty" | "unsupported" | "failed" }>;

function copyStateMessage(state: CopyState | null): string | null {
  if (state === null) return null;
  const label = OUTPUT_LABELS[state.field];
  if (state.kind === "success") return `${label}をコピーしました。`;
  if (state.kind === "empty") return `${label}にコピーする内容がありません。`;
  if (state.kind === "unsupported") return "このブラウザではコピー機能を利用できません。内容を選択してコピーしてください。";
  return "コピーできませんでした。ブラウザの権限を確認してください。";
}

export function SeisakuComposeForm({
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
  const [sourceMaterials, setSourceMaterials] = useState("");
  const [targetAge, setTargetAge] = useState("");
  const [season, setSeason] = useState("");
  const [editor, setEditor] = useState(createSeisakuEditor);
  const draft = editor.draft;
  const generation = useTextGeneration({ featureId: "seisaku", organizationId: gardenState.selectedGardenId, userId, onUnauthorized });
  const view = useMemo(() => seisakuRunView(generation.state), [generation.state]);
  const accessDenied = seisakuAccessDenied(generation.state);
  const hideContent = accessDenied;
  const location = useLocation();
  const [handoff, setHandoff] = useState<SeisakuHandoff>({ kind: "idle" });
  const handoffRef = useRef(handoff);
  const plannedPush = useRef<SeisakuHandoff | null>(null);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const publishHandoff = useCallback((event: SeisakuHandoffEvent) => {
    const next = reduceSeisakuHandoff(handoffRef.current, event);
    handoffRef.current = next;
    setHandoff(next);
    return next;
  }, []);
  const launching = handoff.kind === "pending";
  const [discardRecoveryOpen, setDiscardRecoveryOpen] = useState(false);
  const recoveryLock = useRef(false);
  const liveSelection = useRef({ client: generation.client, runId: generation.runId, pathname: location.pathname });
  liveSelection.current = { client: generation.client, runId: generation.runId, pathname: location.pathname };
  const isMounted = useIsMounted();
  const [editorArtifact, setEditorArtifact] = useState<{ runId: string; artifactId: string } | null>(null);
  const [draftError, setDraftError] = useState<SeisakuOutputField | null>(null);
  const artifactId = !hideContent && editorArtifact?.runId === generation.runId ? editorArtifact.artifactId : null;
  const target = useTextEditorTarget(generation.client, artifactId);
  const activeTarget = useRef(target); activeTarget.current = target;
  const currentEditor = useRef<TextEditorState<"seisaku"> | null>(null);
  const [savedEditor, setSavedEditor] = useState<TextEditorState<"seisaku"> | null>(null);
  const [unsavedEditorTarget, setUnsavedEditorTarget] = useState<TextEditorTarget<"seisaku"> | null>(null);
  const initialDraft = useMemo(() => seisakuHandoffSeed(handoff, generation.state, target), [handoff, generation.state, target]);
  const editorReady = savedEditor?.target === target && savedEditor?.kind === "ready";
  const editorIdle = editorReady && savedEditor.operation === null;
  const editorOperating = editorReady && savedEditor.operation !== null;
  const editorDirty = target !== null && unsavedEditorTarget === target;
  function editorChanged(state: TextEditorState<"seisaku">) {
    if (state.target !== activeTarget.current) return;
    currentEditor.current = state;
    setSavedEditor(state);
    if (state.kind === "ready") setUnsavedEditorTarget(state.dirty ? state.target : null);
    else if (state.kind === "loading") setUnsavedEditorTarget(null);
    const kept = handoffRef.current;
    if (state.kind === "ready" && !state.dirty && state.operation === null && kept.kind === "accepted"
      && generation.state.kind === "ready" && generation.state.target === kept.receipt.target
      && generation.state.run.result?.reference === state.target.artifactId) {
      publishHandoff({ type: "reset" });
      plannedPush.current = null;
    }
  }
  const [copyState, setCopyState] = useState<CopyState | null>(null);
  const [check, setCheck] = useState(createSeisakuCheckState);
  const copyControllerRef = useRef<ReturnType<typeof createSeisakuCopyController> | null>(null);
  const isNavigationLocked = useCallback(() => {
    const current = currentEditor.current;
    return current?.target === activeTarget.current && current?.kind === "ready" && current.operation !== null;
  }, []);
  const isPlannedRunPush = useCallback((current: { pathname: string; search: string }, next: { pathname: string; search: string }) => (
    plannedPush.current !== null && seisakuPlannedRunPush(plannedPush.current, generation.client, current, next)
  ), [generation.client]);
  const discardGeneration = useCallback(() => {
    publishHandoff({ type: "reset" });
    plannedPush.current = null;
    copyControllerRef.current?.invalidate();
    setSourceMaterials("");
    setTargetAge("");
    setSeason("");
    setEditor(createSeisakuEditor());
    setSubmissionError(null);
    setDiscardRecoveryOpen(false);
    recoveryLock.current = false;
    currentEditor.current = null;
    setSavedEditor(null);
    setUnsavedEditorTarget(null);
    setEditorArtifact(null);
    setDraftError(null);
    setCopyState(null);
    setCheck(createSeisakuCheckState());
  }, [publishHandoff]);
  const navigation = useSeisakuNavigationGuard({
    hasInput: !hideContent && (editorDirty || launching || [sourceMaterials, targetAge, season].some((value) => value.length > 0)
      || (generation.runId === null && editor.edited) || (!editorReady && handoff.kind === "accepted" && handoff.value !== null && handoff.receipt.target.runId === generation.runId)),
    selectedGardenId: gardenState.selectedGardenId,
    onSelectGarden,
    isNavigationLocked,
    isPlannedRunPush,
    onDiscard: discardGeneration,
  });

  useUnmount(() => {
    publishHandoff({ type: "reset" });
    plannedPush.current = null;
    copyControllerRef.current?.invalidate();
  });

  useEffect(() => {
    if (accessDenied) {
      copyControllerRef.current?.invalidate();
      setSourceMaterials("");
      setTargetAge("");
      setSeason("");
      setEditor(createSeisakuEditor());
      publishHandoff({ type: "reset" });
      plannedPush.current = null;
      setSubmissionError(null);
      currentEditor.current = null;
      setSavedEditor(null);
      setUnsavedEditorTarget(null);
      setEditorArtifact(null);
      setCopyState(null);
      setCheck(createSeisakuCheckState());
    }
  }, [accessDenied, publishHandoff]);

  useKeyedSubscription(hideContent ? "hidden" : "shown", () => {
    if (hideContent) copyControllerRef.current?.invalidate();
  });

  useLayoutEffect(() => {
    const kept = handoffRef.current;
    if (kept.kind === "pending") {
      if (kept.source.client !== generation.client || kept.source.runId !== generation.runId || kept.source.pathname !== location.pathname) {
        publishHandoff({ type: "reset" });
        setDiscardRecoveryOpen(false);
        setSubmissionError(null);
      }
      return;
    }
    if (kept.kind !== "accepted") return;
    const observed = "target" in generation.state ? generation.state.target : null;
    if (observed === kept.receipt.target) {
      plannedPush.current = null;
      return;
    }
    if (plannedPush.current === kept && generation.client === kept.source.client
      && location.pathname === kept.source.pathname && generation.runId === kept.source.runId) return;
    plannedPush.current = null;
    publishHandoff({ type: "reset" });
  }, [generation.client, generation.runId, generation.state, location.pathname, location.search, publishHandoff]);

  useEffect(() => {
    if (view.kind !== "draft" || generation.state.kind !== "ready") return;
    const reference = generation.state.run.result?.reference;
    if (reference) setEditorArtifact((current) => current?.runId === view.runId ? current : { runId: view.runId, artifactId: reference });
  }, [view, generation.state]);

  const canGenerate = generation.available && check.phase === "confirmed" && !generation.busy && !launching
    && (generation.state.kind === "idle" || (generation.state.kind === "ready" && view.kind !== "error" && view.kind !== "unknown"
      && ["succeeded", "failed", "cancelled"].includes(generation.state.run.status) && generation.state.run.outcome !== null))
    && (view.kind !== "draft" || editorIdle);

  async function generate() {
    const current = currentEditor.current;
    if (!canGenerate || handoffRef.current.kind === "pending" || (view.kind === "draft"
      && (current?.target !== target || current?.kind !== "ready" || current.operation !== null))) return;
    const parsed = parseSeisakuInput({ source_materials: sourceMaterials, target_age: targetAge, season });
    if (parsed.kind !== "accepted") {
      setCheck((current) => reduceSeisakuCheck(reduceSeisakuCheck(current, { type: "edit" }), { type: "continue", draft: { sourceMaterials, targetAge, season } }));
      return;
    }
    const input = { ...seisakuInputToWire(parsed.value) };
    const kept = handoffRef.current;
    const inherited = current?.target === target && current?.kind === "ready" && current.operation === null ? current.value
      : kept.kind === "accepted" && generation.state.kind === "ready" && generation.state.target === kept.receipt.target ? kept.value
      : generation.runId === null && editor.edited ? draft : null;
    const invalidField = inherited === null ? null : seisakuDraftError(inherited);
    if (invalidField !== null) {
      setDraftError(invalidField);
      document.getElementById(`seisaku-${invalidField}`)?.focus();
      return;
    }
    setDraftError(null);
    setSubmissionError(null);
    const attempt = Symbol("seisaku-generation");
    const begun = publishHandoff({ type: "begin", attempt, value: inherited,
      source: { client: generation.client, runId: generation.runId, pathname: location.pathname, search: location.search } });
    if (begun.kind !== "pending" || begun.attempt !== attempt) return;
    const options = { onAccepted: (receipt: TextRunReceipt<"seisaku">) => {
      const live = liveSelection.current;
      if (!isMounted() || live.client !== begun.source.client || live.runId !== begun.source.runId || live.pathname !== begun.source.pathname) return;
      const next = publishHandoff({ type: "accepted", attempt, receipt });
      if (next.kind === "accepted" && next.attempt === attempt) plannedPush.current = next;
    } };
    const result = generation.runId === null ? await generation.submit(input, options) : await generation.regenerate(input, options);
    finishSubmission(attempt, result);
  }

  function finishSubmission(attempt: symbol, result: TextSubmissionResult<"seisaku">) {
    if (!isMounted() || handoffRef.current.kind !== "pending" || handoffRef.current.attempt !== attempt) return;
    const pending = handoffRef.current;
    const live = liveSelection.current;
    if (live.client !== pending.source.client || live.runId !== pending.source.runId || live.pathname !== pending.source.pathname) {
      publishHandoff({ type: "reset" });
      return;
    }
    publishHandoff({ type: "finished", attempt, result });
    if (result.kind === "rejected" && result.reason === "storage_unavailable") {
      setSubmissionError("送信の準備を保存できませんでした。ブラウザの保存設定を確認してから、生成ボタンを押してください。編集内容は保持しています。");
    }
  }

  async function confirmUnknown() {
    const pending = handoffRef.current;
    if (recoveryLock.current || generation.unknownRecovery !== "confirm" || pending.kind !== "pending" || pending.activity !== "unknown" || isNavigationLocked()) return;
    recoveryLock.current = true;
    const confirming = publishHandoff({ type: "confirm", attempt: pending.attempt });
    if (confirming.kind !== "pending" || confirming.activity !== "confirming") {
      recoveryLock.current = false;
      return;
    }
    setSubmissionError(null);
    try {
      finishSubmission(pending.attempt, await generation.confirmUnknown());
    } finally {
      recoveryLock.current = false;
    }
  }

  function discardUnknown() {
    if (recoveryLock.current || generation.unknownRecovery !== "discard" || isNavigationLocked()) return;
    recoveryLock.current = true;
    if (generation.discardUnknown()) {
      publishHandoff({ type: "reset" });
      setDiscardRecoveryOpen(false);
      setSubmissionError(null);
    } else {
      setSubmissionError("受付不明の情報を解除できませんでした。ブラウザの保存設定を確認してください。解除前の状態を保持しています。");
    }
    recoveryLock.current = false;
  }

  const submission = generation.state.kind === "idle" || generation.state.kind === "ready" ? generation.state.submission : undefined;

  function editInput(apply: () => void) {
    apply();
    setCheck((current) => reduceSeisakuCheck(current, { type: "edit" }));
  }

  async function copyField(field: SeisakuOutputField) {
    setCopyState(null);
    const copyController = copyControllerRef.current ?? (copyControllerRef.current = createSeisakuCopyController());
    const writer = typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function"
      ? (text: string) => navigator.clipboard.writeText(text)
      : undefined;
    const request = copyController.copy(draft[field], writer);
    const outcome = await request.promise;
    if (!copyController.isCurrent(request.attempt)) return;
    setCopyState({ field, kind: outcome.kind });
  }

  function updateDraft(field: SeisakuOutputField, value: string) {
    const copyController = copyControllerRef.current ?? (copyControllerRef.current = createSeisakuCopyController());
    copyController.invalidate();
    setCopyState(null);
    setDraftError(null);
    setEditor((current) => editSeisakuField(current, field, value));
  }

  if (hideContent) {
    return (
      <>
        <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />
        <p className="form-message form-message--error" role={accessDenied ? "alert" : "status"}>{view.message}</p>
      </>
    );
  }

  return (
    <>
      <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />
      <form className="seisaku-compose-form" onSubmit={(event) => { event.preventDefault(); void generate(); }} noValidate>
        <section className="seisaku-compose-card seisaku-compose-card--inputs" aria-labelledby="seisaku-input-title">
          <div className="seisaku-compose-card__heading">
            <div>
              <p className="step-label">SEISAKU</p>
              <h2 id="seisaku-input-title">製作の材料を入力</h2>
            </div>
            <span className="seisaku-compose-badge">下書き</span>
          </div>

          <label className="seisaku-compose-field" htmlFor="seisaku-source-materials">
            <span>素材 <small>必須</small></span>
            <em>園にある材料だけを書きます。</em>
            <textarea
              id="seisaku-source-materials"
              disabled={generation.busy}
              value={sourceMaterials}
              onChange={(event) => editInput(() => setSourceMaterials(event.currentTarget.value))}
              placeholder="例：落ち葉、画用紙、のり"
              required
              spellCheck="false"
            />
          </label>

          <div className="seisaku-compose-options">
            <label className="seisaku-compose-field" htmlFor="seisaku-target-age">
              <span>対象年齢 <small>必須</small></span>
              <em>レシピはこの年齢の前提を守ります。</em>
              <input
                id="seisaku-target-age"
                type="text"
                disabled={generation.busy}
                value={targetAge}
                onChange={(event) => editInput(() => setTargetAge(event.currentTarget.value))}
                placeholder="例：3〜4歳"
                required
                spellCheck="false"
              />
            </label>
            <label className="seisaku-compose-field" htmlFor="seisaku-season">
              <span>季節 <small>必須</small></span>
              <em>実施する季節を書きます。</em>
              <input
                id="seisaku-season"
                type="text"
                disabled={generation.busy}
                value={season}
                onChange={(event) => editInput(() => setSeason(event.currentTarget.value))}
                placeholder="例：秋"
                required
                spellCheck="false"
              />
            </label>
          </div>

          <p className="seisaku-compose-privacy" id="seisaku-privacy-note">
            生成ボタンを押すと入力内容を送信します。生成後の下書きは自動保存します。生成前の編集と未保存の変更は、画面移動・園切替の前に確認してください。個人情報は必要最小限にしてください。
          </p>
          {check.error !== null ? <p className="form-message form-message--error" role="alert">{check.error}</p> : null}
          {check.phase === "input" ? (
            <div className="seisaku-compose-check-actions">
              <button
                className="seisaku-compose-secondary"
                type="button"
                onClick={() => setCheck((current) => reduceSeisakuCheck(current, {
                  type: "continue",
                  draft: { sourceMaterials, targetAge, season },
                }))}
              >
                確認へ進む
              </button>
            </div>
          ) : null}
        </section>

        {check.phase === "privacy" ? (
          <section className="seisaku-compose-card" aria-labelledby="seisaku-privacy-title">
            <div className="seisaku-compose-card__heading">
              <div>
                <p className="step-label">PRIVACY</p>
                <h2 id="seisaku-privacy-title">個人情報の確認</h2>
              </div>
            </div>
            <p className="seisaku-compose-privacy">入力に不要な個人情報が含まれていないか確認してください。確認後、生成ボタンを押すと入力した素材・対象年齢・季節を送信します。</p>
            <div className="seisaku-compose-check-actions">
              <button className="seisaku-compose-secondary" type="button" onClick={() => setCheck((current) => reduceSeisakuCheck(current, { type: "confirm" }))}>
                確認して続ける
              </button>
              <button className="seisaku-compose-copy" type="button" onClick={() => setCheck((current) => reduceSeisakuCheck(current, { type: "back" }))}>
                入力に戻る
              </button>
            </div>
          </section>
        ) : null}

        {check.phase === "confirmed" ? (
          <section className="seisaku-compose-card" role="status" aria-labelledby="seisaku-confirmed-title">
            <h2 id="seisaku-confirmed-title">入力を確認しました</h2>
            <p className="seisaku-compose-privacy">{generation.available ? "生成ボタンから下書きを作れます。内容の確認や修正は人が行います。" : "この機能はまだ公開されていません。生成は始まりません。"}</p>
            <button className="seisaku-compose-copy" type="button" disabled={generation.busy} onClick={() => setCheck((current) => reduceSeisakuCheck(current, { type: "back" }))}>
              入力に戻る
            </button>
          </section>
        ) : null}

        {view.kind !== "idle" ? (
          <section className={`seisaku-compose-source seisaku-compose-source--notice${view.kind === "error" || view.kind === "failed" ? " seisaku-compose-source--error" : ""}`} aria-labelledby="seisaku-result-title" aria-busy={generation.busy}>
            <h2 id="seisaku-result-title">生成結果</h2>
            <p role={view.kind === "error" || view.kind === "failed" ? "alert" : "status"}>{view.message}</p>
            {generation.state.kind === "acceptance_unknown" ? <>
              {generation.unknownRecovery === "confirm" ? <button className="seisaku-compose-secondary" type="button" disabled={handoff.kind !== "pending" || handoff.activity !== "unknown" || editorOperating} onClick={() => { void confirmUnknown(); }}>受付状況を確認</button> : null}
              {generation.unknownRecovery === "discard" ? <><p>前回の送信本文がこの画面に残っていないため、受付状況を確認できません。</p><button className="seisaku-compose-secondary" type="button" disabled={editorOperating} onClick={() => { if (!recoveryLock.current && !isNavigationLocked()) setDiscardRecoveryOpen(true); }}>受付不明を解除</button></> : null}
            </> : null}
            {view.kind === "observation_failed" ? <button className="seisaku-compose-secondary" type="button" onClick={generation.retryObservation}>実行状況を再確認</button> : null}
            {view.kind === "draft" ? (
              <>
                {view.settlementPending ? <p className="seisaku-compose-source__warning">生成結果は取得済みです。利用分の精算は確認中です。</p> : null}
                {initialDraft ? <p className="seisaku-compose-source__note">編集内容を引き継いで下書きを開きます。保存済みの下書きがある場合は、その内容を優先します。</p> : null}
                <details>
                  <summary>AIが生成した原文（9項目）</summary>
                  {SEISAKU_OUTPUT_FIELDS.map((field) => (
                    <div key={field}>
                      <h3>{OUTPUT_LABELS[field]}</h3>
                      <pre>{view.draft[field]}</pre>
                    </div>
                  ))}
                </details>
              </>
            ) : null}
          </section>
        ) : null}

        {target !== null ? (
          <fieldset className="shared-form seisaku-persistent-editor" disabled={generation.busy || launching}>
            <PersistentTextEditor target={target} {...(initialDraft === undefined ? {} : { initialDraft })} onChange={editorChanged}
              fieldLabels={OUTPUT_LABELS} copyFields={SEISAKU_OUTPUT_FIELDS} onUnauthorized={onUnauthorized} />
          </fieldset>
        ) : generation.runId === null ? (
        <section className="seisaku-compose-card" aria-labelledby="seisaku-edit-title">
          <div className="seisaku-compose-card__heading">
            <div>
              <p className="step-label">DRAFT</p>
              <h2 id="seisaku-edit-title">レシピを編集</h2>
            </div>
            <span className="seisaku-compose-badge">下書き</span>
          </div>

          {SEISAKU_OUTPUT_FIELDS.map((field) => (
            <div className="seisaku-compose-edit-field" key={field}>
              <div className="seisaku-compose-field__label">
                <label htmlFor={`seisaku-${field}`}>{OUTPUT_LABELS[field]}</label>
                <button className="seisaku-compose-copy" type="button" onClick={() => void copyField(field)}>
                  {OUTPUT_LABELS[field]}をコピー
                </button>
              </div>
              {field === "duration" || field === "title" ? (
                <input
                  id={`seisaku-${field}`}
                  type="text"
                  value={draft[field]}
                  disabled={generation.busy || launching}
                  aria-invalid={draftError === field}
                  onChange={(event) => updateDraft(field, event.currentTarget.value)}
                  placeholder={`${OUTPUT_LABELS[field]}を入力`}
                />
              ) : (
                <textarea
                  id={`seisaku-${field}`}
                  value={draft[field]}
                  disabled={generation.busy || launching}
                  aria-invalid={draftError === field}
                  onChange={(event) => updateDraft(field, event.currentTarget.value)}
                  placeholder={`${OUTPUT_LABELS[field]}を入力`}
                  spellCheck="false"
                />
              )}
            </div>
          ))}

          {draftError !== null ? <p className="form-message form-message--error" role="alert">{OUTPUT_LABELS[draftError]}は4096文字以内で入力してください。編集内容は保持しています。</p> : null}
          <p className="seisaku-compose-privacy">生成前の編集は、生成した下書きへ引き継ぎます。まだ自動保存されていません。</p>
          {copyState ? <p className="seisaku-compose-copy-status" role="status" aria-live="polite">{copyStateMessage(copyState)}</p> : null}
        </section>
        ) : null}

        {target === null && generation.runId !== null && handoff.kind === "accepted" && handoff.value !== null && handoff.receipt.target.runId === generation.runId ? <p className="seisaku-compose-privacy" role="status">編集内容はこの画面で保持しています。次の生成に引き継ぎます。未保存の内容は、再読み込みすると失われます。</p> : null}
        <section className="seisaku-compose-submit-card" aria-labelledby="seisaku-generate-title">
          <div>
            <p className="step-label">GENERATION</p>
            <h2 id="seisaku-generate-title">製作レシピの生成</h2>
            <p id="seisaku-generation-note">確認した素材・対象年齢・季節を送信します。再生成時は現在の編集内容を新しい下書きへ引き継ぎます。AIの原文は別に確認できます。</p>
            {view.kind === "draft" && !editorIdle ? <p role="status">保存済みの編集を確認してから再生成できます。下書きを取得できない場合は「保存内容を再読込」を押してください。</p> : null}
          </div>
          {submission?.kind === "quota_rejected" ? <p className="form-message form-message--error" role="alert">{submission.retry === "explicit"
            ? "利用枠を超えています。入力と編集内容は保持しています。利用枠を確認してから、生成ボタンで再試行してください。"
            : "利用枠を超えています。送信情報を消去できないため、再送を止めています。入力と編集内容は保持しています。"}</p> : null}
          {submissionError !== null ? <p className="form-message form-message--error" role="alert">{submissionError}</p> : null}
          <button className="seisaku-compose-generate" type="submit" disabled={!canGenerate} aria-disabled={!canGenerate} aria-describedby="seisaku-generation-note">
            {generation.busy ? "生成状況を確認中…" : generation.runId === null ? "製作レシピを生成" : "製作レシピを再生成"}
          </button>
        </section>
      </form>
      {discardRecoveryOpen && generation.unknownRecovery === "discard" ? <SeisakuRecoveryDialog onStay={() => setDiscardRecoveryOpen(false)} onDiscard={discardUnknown} locked={editorOperating} error={submissionError} /> : null}
      {navigation.pending !== null ? (
        <SeisakuLeaveDialog destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} locked={editorOperating} />
      ) : null}
    </>
  );
}
