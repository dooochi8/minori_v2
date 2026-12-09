import { useRef, useState } from "react";
import { Link } from "react-router";
import { ILLUST_TEXT_MAX_LENGTH } from "@minori/contracts";

import { AiResultMessage, RunStateSummary } from "../ai-results/components";
import { useImageGeneration } from "../image-generation/hooks";

import { GardenSelector } from "../garden-selector";
import { useFocusOnChange } from "../platform/use-focus-on-change.js";
import type { GardenState } from "../garden-model";
import { IllustLeaveDialog, useIllustNavigationGuard } from "./navigation-guard";
import { createIllustCheckState, reduceIllustCheck } from "./phases";

export function IllustComposeForm({
  gardenState,
  onSelectGarden,
  onRefreshGardens,
  userId,
  onUnauthorized,
}: {
  readonly gardenState: Extract<GardenState, { readonly kind: "ready" }>;
  readonly onSelectGarden: (gardenId: string) => void;
  readonly onRefreshGardens: () => void;
  readonly userId: string;
  readonly onUnauthorized?: () => void;
}) {
  const [content, setContent] = useState("");
  const [style, setStyle] = useState("");
  const [check, setCheck] = useState(createIllustCheckState);
  const contentRef = useRef<HTMLTextAreaElement>(null);
  const styleRef = useRef<HTMLTextAreaElement>(null);
  const privacyTitleRef = useRef<HTMLHeadingElement>(null);
  const confirmedTitleRef = useRef<HTMLHeadingElement>(null);
  const generation = useImageGeneration({
    featureId: "illust", organizationId: gardenState.selectedGardenId, userId,
    ...(onUnauthorized ? { onUnauthorized } : {}),
  });
  const canRegenerate = generation.action === "regenerate";
  const canGenerate = generation.availability === "available" && check.phase === "ready" &&
    !generation.busy && generation.action !== null;
  const needsRunCheck = !generation.busy && generation.action === null && generation.state.kind !== "idle";

  useFocusOnChange(check, () => {
    if (check.error !== null) return check.error.field === "style" ? styleRef.current : contentRef.current;
    if (check.phase === "privacy") return privacyTitleRef.current;
    if (check.phase === "ready") return confirmedTitleRef.current;
    return null;
  });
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

  function generate() {
    if (!canGenerate || check.phase !== "ready") return;
    const input = { content: check.input.content, style: check.input.style };
    if (canRegenerate) void generation.regenerate(input);
    else void generation.submit(input);
  }

  return (
    <>
      <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />
      <form className="illust-compose-form" onSubmit={(event) => { event.preventDefault(); generate(); }} noValidate>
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
              disabled={generation.busy}
              maxLength={ILLUST_TEXT_MAX_LENGTH * 2}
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
              disabled={generation.busy}
              maxLength={ILLUST_TEXT_MAX_LENGTH * 2}
              required
              spellCheck="false"
            />
          </label>

          <p className="illust-compose-privacy" id="illust-privacy-note">
            入力内容は確認後、生成時に送信します。入力はURLやブラウザストレージへ保存せず、ページ・園・ログイン状態を切り替えると失われます。保存した生成結果はAI結果の履歴から再取得できます。入力がある間の画面移動・園切替は破棄前に確認します。児童の氏名や顔など、個人を特定する情報は入力しないでください。
          </p>
          {check.error !== null ? <p id="illust-input-error" className="form-message form-message--error" role="alert">{check.error.message}</p> : null}
          {check.phase === "input" ? (
            <div className="illust-compose-check-actions">
              <button
                className="illust-compose-secondary form-primary-button"
                type="button"
                disabled={generation.busy}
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
            <p className="illust-compose-privacy">児童本人を再現する依頼には対応できません。作家名やキャラクター名は、色・線・質感・構図の一般的な表現に置き換えます。内容と画風に個人を特定できる情報が含まれていないか確認してください。確認して続けるだけでは送信せず、生成ボタンを押すと入力を送信します。</p>
            <div className="illust-compose-check-actions">
              <button className="illust-compose-secondary form-primary-button" type="button" disabled={generation.busy} onClick={() => setCheck((current) => reduceIllustCheck(current, { type: "confirm" }))}>
                確認して続ける
              </button>
              <button className="illust-compose-copy" type="button" disabled={generation.busy} onClick={backToInput}>
                入力に戻る
              </button>
            </div>
          </section>
        ) : null}

        {check.phase === "ready" ? (
          <section className="illust-compose-card" role="status" aria-labelledby="illust-confirmed-title">
            <div className="illust-compose-card__heading">
              <div>
                <p className="step-label">CONFIRMED INPUT</p>
                <h2 ref={confirmedTitleRef} tabIndex={-1} id="illust-confirmed-title">入力内容を確認しました</h2>
              </div>
            </div>
            <p className="illust-compose-privacy">{generation.availability === "available" ? "下の生成ボタンで、確認した内容と画風を送信します。" : "利用できる状態になるまで、生成は始まりません。"}</p>
            <div className="illust-compose-check-actions">
              <button className="illust-compose-copy" type="button" disabled={generation.busy} onClick={backToInput}>
                入力に戻る
              </button>
            </div>
          </section>
        ) : null}

        <section className="illust-compose-policy" aria-labelledby="illust-availability-title">
          <p className="step-label">GENERATION</p>
          <h2 id="illust-availability-title">{generation.availability === "available" ? "確認してから、イラストを1枚生成します" : generation.availability === "loading" ? "利用できる状態か確認しています…" : generation.availability === "unavailable" ? "この機能はまだ公開されていません" : "利用できる状態か確認できません"}</h2>
          <p className="illust-compose-policy__text">{generation.availability === "available" ? "内容と画風からイラストの下書きを作成します。保存した画像を確認し、PNGでダウンロードできます。" : "入力と個人情報の確認まで進められます。利用可能と確認できるまで生成は始まりません。"}</p>
          {generation.availability === "error" ? <button className="illust-compose-copy" type="button" onClick={generation.refreshAvailability}>利用状態を再確認</button> : null}
        </section>

        <section className="illust-compose-submit-card" aria-labelledby="illust-generate-title">
          <div>
            <p className="step-label">GENERATION</p>
            <h2 id="illust-generate-title">イラストの生成</h2>
            <p id="illust-generation-note">{generation.busy ? "生成結果を確認しています。重複して送信しないで、このままお待ちください。" : needsRunCheck ? "同じ入力を再送せず、状態やAI結果の履歴を確認してください。入力内容は保持しています。" : canRegenerate ? "再生成は別の実行として記録され、成功時に画像枠を1枚分使います。元の保存画像は実行履歴から確認できます。" : "入力と個人情報の確認後に実行できます。成功時に画像枠を1枚分使います。生成した画像は利用前に確認してください。"}</p>
          </div>
          <button className="illust-compose-generate form-primary-button" type="submit" disabled={!canGenerate} aria-disabled={!canGenerate} aria-describedby="illust-generation-note">
            {generation.busy ? "生成結果を確認中…" : needsRunCheck ? "実行状態の確認が必要です" : generation.availability !== "available" ? "イラストを生成（準備中）" : canRegenerate ? "別のイラストを生成" : "イラストを生成"}
          </button>
        </section>
      </form>
      <div className="illust-compose-result" aria-live="polite">
        {generation.state.kind === "submitting" ? <AiResultMessage title="イラストの生成を受け付けています">送信を確認しています。重複して送信する必要はありません。</AiResultMessage> : null}
        {generation.state.kind === "loading" ? <AiResultMessage title="保存した実行結果を確認しています…">現在の園と本人の結果を取得しています。</AiResultMessage> : null}
        {generation.state.kind === "ready" ? <>
          {generation.state.run.status === "succeeded" && generation.state.run.result?.kind === "image" ? <h2>保存したイラスト</h2> : null}
          <RunStateSummary run={generation.state.run} />
          <button className="illust-compose-copy" type="button" onClick={generation.refresh} disabled={generation.busy && generation.state.observing}>状態を再確認</button>
        </> : null}
        {generation.state.kind === "unknown" ? <AiResultMessage title="実行の成否を確認できません">同じ入力を再送せず、状態やAI結果の履歴を確認してください。
          {generation.state.runId !== null ? <button className="illust-compose-copy" type="button" onClick={generation.refresh}>状態を再確認</button> : null}
          <Link className="illust-compose-back" to="/runs">AI結果の履歴を開く</Link>
        </AiResultMessage> : null}
        {generation.state.kind === "failed" ? <AiResultMessage title="生成を開始できませんでした" tone="error">{generation.state.message}
          {generation.runId === null ? null : <><p>元の実行状態を再確認してから、再生成してください。入力内容は保持しています。</p><button className="illust-compose-copy" type="button" onClick={generation.refresh}>状態を再確認</button></>}
        </AiResultMessage> : null}
      </div>
      {navigation.pending !== null ? (
        <IllustLeaveDialog destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} />
      ) : null}
    </>
  );
}
