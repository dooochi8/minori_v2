import { useRef, useState } from "react";
import { ILLUST_TEXT_MAX_LENGTH } from "@minori/contracts";

import { ImageAvailabilityNotice } from "../image-generation/availability-notice";
import { useImageGeneration } from "../image-generation/hooks";
import { ImageGenerationResultPanel } from "../image-generation/result-panel";
import { imageGenerationGuide, imageLeaveDialogCopy } from "../image-generation/copy";
import { imageGenerationSituation } from "../image-generation/model";

import { GardenSelector } from "../garden-selector";
import { useFocusOnChange } from "../platform/use-focus-on-change.js";
import { selectedGardenSuspensions, type GardenState } from "../garden-model";
import { ComposeLeaveDialog, useComposeLeaveGuard } from "../compose-leave-guard";
import { illustNavigationDiscardsInput } from "./model";
import { createIllustCheckState, reduceIllustCheck } from "./phases";
import { ComposePrivacyHints, composePrivacyHints } from "../compose-privacy-hints";
import { PRIVACY_HINTS_FOUND } from "../privacy-hints";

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
    suspendedFeatureIds: selectedGardenSuspensions(gardenState),
    ...(onUnauthorized ? { onUnauthorized } : {}),
  });
  const canRegenerate = generation.action === "regenerate";
  const canGenerate = generation.availability === "available" && check.phase === "ready" &&
    !generation.busy && generation.action !== null;
  const needsRunCheck = !generation.busy && generation.action === null && generation.state.kind !== "idle";
  const generationGuide = imageGenerationGuide("illust", imageGenerationSituation({ busy: generation.busy, runCheck: needsRunCheck, availability: generation.availability, canRegenerate }));

  useFocusOnChange(check, () => {
    if (check.error !== null) return check.error.field === "style" ? styleRef.current : contentRef.current;
    if (check.phase === "privacy") return privacyTitleRef.current;
    if (check.phase === "ready") return confirmedTitleRef.current;
    return null;
  });
  const navigation = useComposeLeaveGuard({
    hasInput: content.length > 0 || style.length > 0,
    selectedGardenId: gardenState.selectedGardenId,
    onSelectGarden,
    discardsInput: illustNavigationDiscardsInput,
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

  const privacyHints = composePrivacyHints("illust-privacy-hints", check.phase === "privacy" ? [content, style] : []);
  return (
    <>
      <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />
      <div className="compose-layout">
        <form className="compose-form" onSubmit={(event) => { event.preventDefault(); generate(); }} noValidate>
          <ImageAvailabilityNotice featureId="illust" availability={generation.availability} onRetry={generation.refreshAvailability} />
          <section className="compose-card" aria-labelledby="illust-input-title">
            <div className="compose-card__heading">
              <div>
                <h2 id="illust-input-title">イラストの題材を入力</h2>
              </div>
              <span className="compose-badge">下書き</span>
            </div>

            <label className="compose-field" htmlFor="illust-content">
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

            <label className="compose-field" htmlFor="illust-style">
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

            <p className="compose-privacy" id="illust-privacy-note">
              入力内容は確認後、生成時に送信します。入力はURLやブラウザストレージへ保存せず、ページ・園・ログイン状態を切り替えると失われます。保存した生成結果はAI結果の履歴から再取得できます。入力がある間の画面移動・園切替は破棄前に確認します。児童の氏名や顔など、個人を特定する情報は入力しないでください。
            </p>
            {check.error !== null ? <p id="illust-input-error" className="form-message form-message--error" role="alert">{check.error.message}</p> : null}
            {check.phase === "input" ? (
              <div className="compose-check-actions">
                <button
                  className="compose-secondary form-primary-button"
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
            <section className="compose-card" aria-labelledby="illust-privacy-title">
              <div className="compose-card__heading">
                <div>
                  <h2 ref={privacyTitleRef} tabIndex={-1} id="illust-privacy-title">個人情報の確認</h2>
                </div>
              </div>
              <p className="compose-privacy">児童本人を再現する依頼には対応できません。作家名やキャラクター名は、色・線・質感・構図の一般的な表現に置き換えます。内容と画風に個人を特定できる情報が含まれていないか確認してください。確認して続けるだけでは送信せず、生成ボタンを押すと入力を送信します。</p>
              <ComposePrivacyHints view={privacyHints} lead={PRIVACY_HINTS_FOUND} />
              <div className="compose-check-actions">
                <button className="compose-secondary form-primary-button" type="button" aria-describedby={privacyHints.describedBy} disabled={generation.busy} onClick={() => setCheck((current) => reduceIllustCheck(current, { type: "confirm" }))}>
                  確認して続ける
                </button>
                <button className="compose-copy" type="button" disabled={generation.busy} onClick={backToInput}>
                  入力に戻る
                </button>
              </div>
            </section>
          ) : null}

          {check.phase === "ready" ? (
            <section className="compose-card" role="status" aria-labelledby="illust-confirmed-title">
              <div className="compose-card__heading">
                <div>
                  <h2 ref={confirmedTitleRef} tabIndex={-1} id="illust-confirmed-title">入力内容を確認しました</h2>
                </div>
              </div>
              <p className="compose-privacy">{generation.availability === "available" ? "下の生成ボタンで、確認した内容と画風を送信します。" : "利用できる状態になるまで、生成は始まりません。"}</p>
              <div className="compose-check-actions">
                <button className="compose-copy" type="button" disabled={generation.busy} onClick={backToInput}>
                  入力に戻る
                </button>
              </div>
            </section>
          ) : null}

          {generation.availability === "available" ? (
            <section className="compose-policy" aria-labelledby="illust-availability-title">
              <h2 id="illust-availability-title">確認してから、イラストを1枚生成します</h2>
              <p className="compose-policy__text">内容と画風からイラストの下書きを作成します。保存した画像を確認し、PNGでダウンロードできます。</p>
            </section>
          ) : null}

          <section className="compose-submit-card" aria-labelledby="illust-generate-title">
            <div>
              <h2 id="illust-generate-title">イラストの生成</h2>
              <p id="illust-generation-note" className="compose-submit-card__note">{generationGuide.note}</p>
            </div>
            <button className="compose-generate form-primary-button" type="submit" disabled={!canGenerate} aria-disabled={!canGenerate} aria-describedby="illust-generation-note">
              {generationGuide.button}
            </button>
          </section>
        </form>
        <ImageGenerationResultPanel featureId="illust" generation={generation} />
      </div>
      <ComposeLeaveDialog {...imageLeaveDialogCopy.illust} destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} />
    </>
  );
}
