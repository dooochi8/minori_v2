import { useEffect, useRef, useState } from "react";

import { YOUROKU_GRADES, YOUROKU_OUTPUT_FIELDS, type YourokuOutputField } from "@minori/contracts";

import { GardenSelector } from "../garden-selector";
import type { GardenState } from "../garden-model";
import { createYourokuCopyController } from "./model";
import { YourokuLeaveDialog, useYourokuNavigationGuard } from "./navigation-guard";
import { createYourokuCheckState, reduceYourokuCheck } from "./phases";

const OUTPUT_LABELS = {
  draft: "文案",
  cautions: "注意点",
  revision_candidates: "修正候補",
} as const satisfies Record<YourokuOutputField, string>;

const EMPTY_DRAFT = {
  draft: "",
  cautions: "",
  revision_candidates: "",
} as const satisfies Record<YourokuOutputField, string>;

type CopyState =
  | Readonly<{ field: YourokuOutputField; kind: "success" }>
  | Readonly<{ field: YourokuOutputField; kind: "empty" | "unsupported" | "failed" }>;

function copyStateMessage(state: CopyState | null): string | null {
  if (state === null) return null;
  const label = OUTPUT_LABELS[state.field];
  if (state.kind === "success") return `${label}をコピーしました。`;
  if (state.kind === "empty") return `${label}にコピーする内容がありません。`;
  if (state.kind === "unsupported") return "このブラウザではコピー機能を利用できません。内容を選択してコピーしてください。";
  return "コピーできませんでした。ブラウザの権限を確認してください。";
}

export function YourokuComposeForm({
  gardenState,
  onSelectGarden,
  onRefreshGardens,
}: {
  readonly gardenState: Extract<GardenState, { readonly kind: "ready" }>;
  readonly onSelectGarden: (gardenId: string) => void;
  readonly onRefreshGardens: () => void;
}) {
  const [grade, setGrade] = useState("");
  const [episode, setEpisode] = useState("");
  const [priorRecord, setPriorRecord] = useState("");
  const [draft, setDraft] = useState<Record<YourokuOutputField, string>>(EMPTY_DRAFT);
  const [copyState, setCopyState] = useState<CopyState | null>(null);
  const [check, setCheck] = useState(createYourokuCheckState);
  const copyControllerRef = useRef<ReturnType<typeof createYourokuCopyController> | null>(null);
  const navigation = useYourokuNavigationGuard({
    hasInput: [grade, episode, priorRecord, ...YOUROKU_OUTPUT_FIELDS.map((field) => draft[field])].some((value) => value.length > 0),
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
    setCheck((current) => reduceYourokuCheck(current, { type: "edit" }));
  }

  async function copyField(field: YourokuOutputField) {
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
    setDraft((current) => ({ ...current, [field]: value }));
  }

  return (
    <>
      <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />
      <form className="youroku-compose-form" onSubmit={(event) => event.preventDefault()} noValidate>
        <section className="youroku-compose-card youroku-compose-card--inputs" aria-labelledby="youroku-input-title">
          <div className="youroku-compose-card__heading">
            <div>
              <p className="step-label">YOUROKU</p>
              <h2 id="youroku-input-title">指導要録の材料を入力</h2>
            </div>
            <span className="youroku-compose-badge">下書き</span>
          </div>

          <label className="youroku-compose-field" htmlFor="youroku-grade">
            <span>学年 <small>必須</small></span>
            <em>年少以前、年少、年中、年長から選びます。</em>
            <select
              id="youroku-grade"
              value={grade}
              onChange={(event) => editInput(() => setGrade(event.currentTarget.value))}
              required
            >
              <option value="">学年を選ぶ</option>
              {YOUROKU_GRADES.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
          </label>

          <label className="youroku-compose-field" htmlFor="youroku-episode">
            <span>今年のエピソード <small>必須</small></span>
            <em>見た事実だけを書きます。足りないときは、あとで不足として残します。</em>
            <textarea
              id="youroku-episode"
              value={episode}
              onChange={(event) => editInput(() => setEpisode(event.currentTarget.value))}
              placeholder="例：積み木で長い道を作り、隣の友達に通してよいと声をかけた。"
              required
              spellCheck="false"
            />
          </label>

          <label className="youroku-compose-field" htmlFor="youroku-prior-record">
            <span>前年度記録 <small>任意</small></span>
            <em>空欄のときは、昨年との違いを作りません。</em>
            <textarea
              id="youroku-prior-record"
              value={priorRecord}
              onChange={(event) => editInput(() => setPriorRecord(event.currentTarget.value))}
              placeholder="例：去年は積み木を一人で積んで崩していた。"
              spellCheck="false"
            />
          </label>

          <p className="youroku-compose-privacy" id="youroku-privacy-note">
            入力内容と編集内容はこの画面内のメモリだけで扱います。外部送信や永続保存は行わず、ページ・園・Sessionを切り替えると失われます。入力がある間の画面移動・園切替は、破棄前に確認します。Session失効時は安全のため確認せず破棄します。個人情報は必要最小限にしてください。人の確認前は下書きです。完成や提出済みにはしません。
          </p>
          {check.error !== null ? <p className="form-message form-message--error" role="alert">{check.error}</p> : null}
          {check.phase === "input" ? (
            <div className="youroku-compose-check-actions">
              <button
                className="youroku-compose-secondary"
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
          <section className="youroku-compose-card" aria-labelledby="youroku-privacy-title">
            <div className="youroku-compose-card__heading">
              <div>
                <p className="step-label">PRIVACY</p>
                <h2 id="youroku-privacy-title">個人情報の確認</h2>
              </div>
            </div>
            <p className="youroku-compose-privacy">入力に個人情報が含まれるときは、実行前に確認します。この画面は外部へ送信しません。</p>
            <div className="youroku-compose-check-actions">
              <button className="youroku-compose-secondary" type="button" onClick={() => setCheck((current) => reduceYourokuCheck(current, { type: "confirm" }))}>
                確認して続ける
              </button>
              <button className="youroku-compose-copy" type="button" onClick={() => setCheck((current) => reduceYourokuCheck(current, { type: "back" }))}>
                入力に戻る
              </button>
            </div>
          </section>
        ) : null}

        {check.phase === "unpublished" ? (
          <section className="youroku-compose-card" role="status" aria-labelledby="youroku-unpublished-title">
            <div className="youroku-compose-card__heading">
              <div>
                <p className="step-label">UNPUBLISHED</p>
                <h2 id="youroku-unpublished-title">この機能はまだ公開されていません</h2>
              </div>
            </div>
            <p className="youroku-compose-privacy">生成は始まりません。文案、注意点、修正候補は手動のままです。人の確認前は下書きです。完成や提出済みにはしません。</p>
            <div className="youroku-compose-check-actions">
              <button className="youroku-compose-copy" type="button" onClick={() => setCheck((current) => reduceYourokuCheck(current, { type: "back" }))}>
                入力に戻る
              </button>
            </div>
          </section>
        ) : null}

        <section className="youroku-compose-card" aria-labelledby="youroku-edit-title">
          <div className="youroku-compose-card__heading">
            <div>
              <p className="step-label">MANUAL EDIT</p>
              <h2 id="youroku-edit-title">文案と校正を編集</h2>
            </div>
            <span className="youroku-compose-badge">未確認</span>
          </div>

          {YOUROKU_OUTPUT_FIELDS.map((field) => (
            <div className="youroku-compose-edit-field" key={field}>
              <div className="youroku-compose-field__label">
                <label htmlFor={`youroku-${field}`}>{OUTPUT_LABELS[field]}</label>
                <button className="youroku-compose-copy" type="button" onClick={() => void copyField(field)}>
                  {OUTPUT_LABELS[field]}をコピー
                </button>
              </div>
              <textarea
                id={`youroku-${field}`}
                value={draft[field]}
                onChange={(event) => updateDraft(field, event.currentTarget.value)}
                placeholder={`${OUTPUT_LABELS[field]}を入力`}
                spellCheck="false"
              />
            </div>
          ))}

          {copyState ? <p className="youroku-compose-copy-status" role="status" aria-live="polite">{copyStateMessage(copyState)}</p> : null}
        </section>

        <section className="youroku-compose-submit-card" aria-labelledby="youroku-generate-title">
          <div>
            <p className="step-label">GENERATION</p>
            <h2 id="youroku-generate-title">指導要録の生成</h2>
            <p id="youroku-generation-note">実AI接続と生成経路は準備中です。入力内容を送信したり、架空の結果を表示したりしません。</p>
          </div>
          <button className="youroku-compose-generate" type="submit" disabled aria-disabled="true" aria-describedby="youroku-generation-note">
            指導要録を生成（準備中）
          </button>
        </section>
      </form>
      {navigation.pending !== null ? (
        <YourokuLeaveDialog destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} />
      ) : null}
    </>
  );
}
