import { useEffect, useRef, useState } from "react";

import { GardenSelector } from "../garden-selector";
import type { GardenState } from "../garden-model";
import { IllustLeaveDialog, useIllustNavigationGuard } from "./navigation-guard";
import { createIllustCheckState, reduceIllustCheck } from "./phases";

export function IllustComposeForm({
  gardenState,
  onSelectGarden,
  onRefreshGardens,
}: {
  readonly gardenState: Extract<GardenState, { readonly kind: "ready" }>;
  readonly onSelectGarden: (gardenId: string) => void;
  readonly onRefreshGardens: () => void;
}) {
  const [content, setContent] = useState("");
  const [style, setStyle] = useState("");
  const [check, setCheck] = useState(createIllustCheckState);
  const contentRef = useRef<HTMLTextAreaElement>(null);
  const styleRef = useRef<HTMLTextAreaElement>(null);
  const privacyTitleRef = useRef<HTMLHeadingElement>(null);
  const unpublishedTitleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (check.error !== null) {
      const field = check.error.field === "style" ? styleRef.current : contentRef.current;
      field?.focus();
    } else if (check.phase === "privacy") {
      privacyTitleRef.current?.focus();
    } else if (check.phase === "unpublished") {
      unpublishedTitleRef.current?.focus();
    }
  }, [check]);
  const navigation = useIllustNavigationGuard({
    hasInput: content.length > 0 || style.length > 0,
    selectedGardenId: gardenState.selectedGardenId,
    onSelectGarden,
  });

  function editInput(apply: () => void) {
    apply();
    setCheck((current) => reduceIllustCheck(current, { type: "edit" }));
  }

  function backToInput() {
    setCheck((current) => reduceIllustCheck(current, { type: "back" }));
    contentRef.current?.focus();
  }

  return (
    <>
      <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />
      <form className="illust-compose-form" onSubmit={(event) => event.preventDefault()} noValidate>
        <section className="illust-compose-card illust-compose-card--inputs" aria-labelledby="illust-input-title">
          <div className="illust-compose-card__heading">
            <div>
              <p className="step-label">ILLUST</p>
              <h2 id="illust-input-title">イラストの題材を入力</h2>
            </div>
            <span className="illust-compose-badge">下書き</span>
          </div>

          <label className="illust-compose-field" htmlFor="illust-content">
            <span>内容 <small>必須</small></span>
            <em>描く場面だけを書きます。</em>
            <textarea
              ref={contentRef}
              id="illust-content"
              aria-invalid={check.error?.field === "content"}
              aria-describedby={check.error?.field === "content" ? "illust-privacy-note illust-input-error" : "illust-privacy-note"}
              value={content}
              onChange={(event) => editInput(() => setContent(event.currentTarget.value))}
              placeholder="例：園庭の大きな木"
              required
              spellCheck="false"
            />
          </label>

          <label className="illust-compose-field" htmlFor="illust-style">
            <span>画風 <small>必須</small></span>
            <em>色や線の雰囲気だけを書きます。</em>
            <textarea
              ref={styleRef}
              id="illust-style"
              aria-invalid={check.error?.field === "style"}
              aria-describedby={check.error?.field === "style" ? "illust-privacy-note illust-input-error" : "illust-privacy-note"}
              value={style}
              onChange={(event) => editInput(() => setStyle(event.currentTarget.value))}
              placeholder="例：やわらかい水彩"
              required
              spellCheck="false"
            />
          </label>

          <p className="illust-compose-privacy" id="illust-privacy-note">
            入力内容はこの画面内のメモリだけで扱います。外部送信や永続保存は行わず、ページ・園・Sessionを切り替えると失われます。入力がある間の画面移動・園切替は、破棄前に確認します。Session失効時は安全のため確認せず破棄します。個人情報は必要最小限にしてください。
          </p>
          {check.error !== null ? <p id="illust-input-error" className="form-message form-message--error" role="alert">{check.error.message}</p> : null}
          {check.phase === "input" ? (
            <div className="illust-compose-check-actions">
              <button
                className="illust-compose-secondary"
                type="button"
                onClick={() => setCheck((current) => reduceIllustCheck(current, {
                  type: "continue",
                  draft: { content, style },
                }))}
              >
                確認へ進む
              </button>
            </div>
          ) : null}
        </section>

        {check.phase === "privacy" ? (
          <section className="illust-compose-card" aria-labelledby="illust-privacy-title">
            <div className="illust-compose-card__heading">
              <div>
                <p className="step-label">PRIVACY</p>
                <h2 ref={privacyTitleRef} tabIndex={-1} id="illust-privacy-title">個人情報の確認</h2>
              </div>
            </div>
            <p className="illust-compose-privacy">児童本人を再現する依頼には対応できません。作家名やキャラクター名は、色・線・質感・構図の一般的な表現に置き換えます。この画面は外部へ送信しません。</p>
            <div className="illust-compose-check-actions">
              <button className="illust-compose-secondary" type="button" onClick={() => setCheck((current) => reduceIllustCheck(current, { type: "confirm" }))}>
                確認して続ける
              </button>
              <button className="illust-compose-copy" type="button" onClick={backToInput}>
                入力に戻る
              </button>
            </div>
          </section>
        ) : null}

        {check.phase === "unpublished" ? (
          <section className="illust-compose-card" role="status" aria-labelledby="illust-unpublished-title">
            <div className="illust-compose-card__heading">
              <div>
                <p className="step-label">UNPUBLISHED</p>
                <h2 ref={unpublishedTitleRef} tabIndex={-1} id="illust-unpublished-title">この機能はまだ公開されていません</h2>
              </div>
            </div>
            <p className="illust-compose-privacy">生成は始まりません。画像の表示やダウンロードはしません。公開や提出はしません。</p>
            <div className="illust-compose-check-actions">
              <button className="illust-compose-copy" type="button" onClick={backToInput}>
                入力に戻る
              </button>
            </div>
          </section>
        ) : null}

        <section className="illust-compose-submit-card" aria-labelledby="illust-generate-title">
          <div>
            <p className="step-label">GENERATION</p>
            <h2 id="illust-generate-title">イラストの生成</h2>
            <p id="illust-generation-note">実AI接続と生成経路は準備中です。入力内容を送信したり、架空の画像を表示したりしません。</p>
          </div>
          <button className="illust-compose-generate" type="submit" disabled aria-disabled="true" aria-describedby="illust-generation-note">
            イラストを生成（準備中）
          </button>
        </section>
      </form>
      {navigation.pending !== null ? (
        <IllustLeaveDialog destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} />
      ) : null}
    </>
  );
}
