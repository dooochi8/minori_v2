import { useEffect, useRef, useState } from "react";

import { SEISAKU_OUTPUT_FIELDS, type SeisakuOutputField } from "@minori/contracts";

import { GardenSelector } from "../garden-selector";
import type { GardenState } from "../garden-model";
import { createSeisakuCopyController } from "./model";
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

const EMPTY_DRAFT = {
  title: "",
  materials: "",
  preparation: "",
  steps: "",
  duration: "",
  aim: "",
  safety_notes: "",
  how_to_play: "",
  arrangement: "",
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
  onSelectGarden,
  onRefreshGardens,
}: {
  readonly gardenState: Extract<GardenState, { readonly kind: "ready" }>;
  readonly onSelectGarden: (gardenId: string) => void;
  readonly onRefreshGardens: () => void;
}) {
  const [sourceMaterials, setSourceMaterials] = useState("");
  const [targetAge, setTargetAge] = useState("");
  const [season, setSeason] = useState("");
  const [draft, setDraft] = useState<Record<SeisakuOutputField, string>>(EMPTY_DRAFT);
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
    setDraft((current) => ({ ...current, [field]: value }));
  }

  return (
    <>
      <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />
      <form className="seisaku-compose-form" onSubmit={(event) => event.preventDefault()} noValidate>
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
                value={season}
                onChange={(event) => editInput(() => setSeason(event.currentTarget.value))}
                placeholder="例：秋"
                required
                spellCheck="false"
              />
            </label>
          </div>

          <p className="seisaku-compose-privacy" id="seisaku-privacy-note">
            入力内容と編集内容はこの画面内のメモリだけで扱います。外部送信や永続保存は行わず、ページ・園・Sessionを切り替えると失われます。入力がある間の画面移動・園切替は、破棄前に確認します。Session失効時は安全のため確認せず破棄します。個人情報は必要最小限にしてください。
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
            <p className="seisaku-compose-privacy">入力に個人情報が含まれるときは、実行前に確認します。この画面は外部へ送信しません。</p>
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

        {check.phase === "unpublished" ? (
          <section className="seisaku-compose-card" role="status" aria-labelledby="seisaku-unpublished-title">
            <div className="seisaku-compose-card__heading">
              <div>
                <p className="step-label">UNPUBLISHED</p>
                <h2 id="seisaku-unpublished-title">この機能はまだ公開されていません</h2>
              </div>
            </div>
            <p className="seisaku-compose-privacy">生成は始まりません。タイトルからアレンジまでは手動のままです。公開や提出はしません。</p>
            <div className="seisaku-compose-check-actions">
              <button className="seisaku-compose-copy" type="button" onClick={() => setCheck((current) => reduceSeisakuCheck(current, { type: "back" }))}>
                入力に戻る
              </button>
            </div>
          </section>
        ) : null}

        <section className="seisaku-compose-card" aria-labelledby="seisaku-edit-title">
          <div className="seisaku-compose-card__heading">
            <div>
              <p className="step-label">MANUAL EDIT</p>
              <h2 id="seisaku-edit-title">レシピを編集</h2>
            </div>
            <span className="seisaku-compose-badge">手動</span>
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
            <p id="seisaku-generation-note">実AI接続と生成経路は準備中です。入力内容を送信したり、架空の結果を表示したりしません。</p>
          </div>
          <button className="seisaku-compose-generate" type="submit" disabled aria-disabled="true" aria-describedby="seisaku-generation-note">
            製作レシピを生成（準備中）
          </button>
        </section>
      </form>
      {navigation.pending !== null ? (
        <SeisakuLeaveDialog destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} />
      ) : null}
    </>
  );
}
