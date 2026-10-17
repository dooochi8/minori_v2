import { useEffect, useMemo, useRef, useState } from "react";

import { parseSeisakuInput, seisakuInputToWire, SEISAKU_OUTPUT_FIELDS, type SeisakuOutputField } from "@minori/contracts";

import { GardenSelector } from "../garden-selector";
import type { GardenState } from "../garden-model";
import { createSeisakuCopyController } from "./model";
import { useTextGeneration } from "../text-generation/hooks";
import { createSeisakuEditor, editSeisakuField, receiveSeisakuDraft, seisakuAccessDenied, seisakuRunView } from "./generation-model";
import { SeisakuLeaveDialog, useSeisakuNavigationGuard } from "./navigation-guard";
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
  const hideContent = accessDenied || generation.state.kind === "acceptance_unknown";
  const [copyState, setCopyState] = useState<CopyState | null>(null);
  const [check, setCheck] = useState(createSeisakuCheckState);
  const copyControllerRef = useRef<ReturnType<typeof createSeisakuCopyController> | null>(null);
  const navigation = useSeisakuNavigationGuard({
    hasInput: [sourceMaterials, targetAge, season, ...SEISAKU_OUTPUT_FIELDS.map((field) => draft[field])].some((value) => value.length > 0),
    selectedGardenId: gardenState.selectedGardenId,
    onSelectGarden,
  });

  useEffect(() => {
    return () => {
      copyControllerRef.current?.invalidate();
    };
  }, []);

  useEffect(() => {
    if (accessDenied) {
      copyControllerRef.current?.invalidate();
      setSourceMaterials("");
      setTargetAge("");
      setSeason("");
      setEditor(createSeisakuEditor());
      setCopyState(null);
      setCheck(createSeisakuCheckState());
    } else if (view.kind === "draft") {
      setEditor((current) => receiveSeisakuDraft(current, view.runId, view.draft));
    }
  }, [accessDenied, view]);

  useEffect(() => {
    if (hideContent) copyControllerRef.current?.invalidate();
  }, [hideContent]);

  const canGenerate = generation.available && check.phase === "confirmed" && !generation.busy && view.kind !== "unknown" && (
    generation.runId === null || (generation.state.kind === "ready" && ["succeeded", "failed", "cancelled"].includes(generation.state.run.status) && generation.state.run.outcome !== null)
  );

  function generate() {
    if (!canGenerate) return;
    const parsed = parseSeisakuInput({ source_materials: sourceMaterials, target_age: targetAge, season });
    if (parsed.kind !== "accepted") {
      setCheck((current) => reduceSeisakuCheck(reduceSeisakuCheck(current, { type: "edit" }), { type: "continue", draft: { sourceMaterials, targetAge, season } }));
      return;
    }
    const input = { ...seisakuInputToWire(parsed.value) };
    if (generation.runId === null) void generation.submit(input);
    else void generation.regenerate(input);
  }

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
      <form className="seisaku-compose-form" onSubmit={(event) => { event.preventDefault(); generate(); }} noValidate>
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
            生成ボタンを押すと入力内容を送信します。手動の編集内容は保存されません。画面移動・園切替は破棄前に確認し、Session失効時は安全のため破棄します。個人情報は必要最小限にしてください。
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
            {view.kind === "draft" ? (
              <>
                {view.settlementPending ? <p className="seisaku-compose-source__warning">生成結果は取得済みです。利用分の精算は確認中です。</p> : null}
                {editor.edited ? <p className="seisaku-compose-source__note">手動の編集内容を保持しています。新しいAI出力は編集欄へ上書きしていません。</p> : null}
                <details open={editor.edited}>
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
                  onChange={(event) => updateDraft(field, event.currentTarget.value)}
                  placeholder={`${OUTPUT_LABELS[field]}を入力`}
                />
              ) : (
                <textarea
                  id={`seisaku-${field}`}
                  value={draft[field]}
                  onChange={(event) => updateDraft(field, event.currentTarget.value)}
                  placeholder={`${OUTPUT_LABELS[field]}を入力`}
                  spellCheck="false"
                />
              )}
            </div>
          ))}

          {copyState ? <p className="seisaku-compose-copy-status" role="status" aria-live="polite">{copyStateMessage(copyState)}</p> : null}
        </section>

        <section className="seisaku-compose-submit-card" aria-labelledby="seisaku-generate-title">
          <div>
            <p className="step-label">GENERATION</p>
            <h2 id="seisaku-generate-title">製作レシピの生成</h2>
            <p id="seisaku-generation-note">確認した素材・対象年齢・季節を送信します。再生成しても、手動の編集内容を保持します。保存・共有は準備中です。</p>
          </div>
          <button className="seisaku-compose-generate" type="submit" disabled={!canGenerate} aria-disabled={!canGenerate} aria-describedby="seisaku-generation-note">
            {generation.busy ? "生成状況を確認中…" : generation.runId === null ? "製作レシピを生成" : "製作レシピを再生成"}
          </button>
        </section>
      </form>
      {navigation.pending !== null ? (
        <SeisakuLeaveDialog destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} />
      ) : null}
    </>
  );
}
