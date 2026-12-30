import { useState } from "react";

import { ImageAvailabilityNotice } from "../image-generation/availability-notice";
import { useImageGeneration } from "../image-generation/hooks";
import { ImageGenerationResultPanel } from "../image-generation/result-panel";
import { imageGenerationGuide, imageLeaveDialogCopy } from "../image-generation/copy";
import { imageGenerationSituation } from "../image-generation/model";

import { NURIE_AGES, type NurieInputField } from "@minori/contracts";

import { GardenGenerationBlock } from "../generation-block/garden-block";
import { GardenSelector } from "../garden-selector";
import { gardenGenerationStop, selectedGarden, type GardenRecheck, type GardenState } from "../garden-model";
import { ComposeLeaveDialog, useComposeLeaveGuard } from "../compose-leave-guard";
import { ComposePrivacyCheck } from "../compose-privacy-check";
import { JellyLabel } from "../jelly-label";
import type { ComposeScreenField } from "../compose-check";
import { useComposeCheckFocus } from "../compose-check-focus";
import { ComposeField } from "../compose-field";
import { nurieNavigationDiscardsInput } from "./model";
import { createNurieCheckState, reduceNurieCheck } from "./phases";

const NURIE_FIELD_IDS: Readonly<Record<ComposeScreenField<NurieInputField>, string>> = {
  theme: "nurie-theme",
  target_age: "nurie-target-age",
};

export function NurieComposeForm({
  gardenState,
  onSelectGarden,
  onRefreshGardens,
  onRecheckGardens,
  userId,
  onUnauthorized,
}: {
  readonly gardenState: Extract<GardenState, { readonly kind: "ready" }>;
  readonly onSelectGarden: (gardenId: string) => void;
  readonly onRefreshGardens: () => void;
  readonly onRecheckGardens: () => Promise<GardenRecheck>;
  readonly userId: string;
  readonly onUnauthorized?: () => void;
}) {
  const [theme, setTheme] = useState("");
  const [targetAge, setTargetAge] = useState("");
  const [check, setCheck] = useState(createNurieCheckState);
  const { inputError, privacyTitleRef, confirmedTitleRef, backToInput } = useComposeCheckFocus(check, {
    fieldIds: NURIE_FIELD_IDS,
    firstField: "theme",
    back: () => setCheck((current) => reduceNurieCheck(current, { type: "back" })),
  });
  const generation = useImageGeneration({ featureId: "nurie", organizationId: gardenState.selectedGardenId, userId,
    gardenStop: gardenGenerationStop(selectedGarden(gardenState), "nurie"),
    onGardenStopped: onRecheckGardens,
    ...(onUnauthorized ? { onUnauthorized } : {}) });
  const canRegenerate = generation.action === "regenerate";
  const needsRefresh = generation.state.kind === "failed" && generation.runId !== null;
  const generationGuide = imageGenerationGuide("nurie", imageGenerationSituation({ busy: generation.busy, runCheck: needsRefresh, availability: generation.availability, canRegenerate }));
  const canGenerate = generation.availability === "available" && check.phase === "confirmed" &&
    !generation.busy && generation.action !== null;
  const navigation = useComposeLeaveGuard({
    hasInput: theme.length > 0 || targetAge.length > 0,
    selectedGardenId: gardenState.selectedGardenId,
    onSelectGarden,
    discardsInput: nurieNavigationDiscardsInput,
  });

  function editInput(apply: () => void) {
    apply();
    setCheck((current) => reduceNurieCheck(current, { type: "edit" }));
  }

  function generate() {
    if (!canGenerate) return;
    const input = { theme, target_age: targetAge };
    if (canRegenerate) void generation.regenerate(input);
    else void generation.submit(input);
  }

  return (
    <>
      <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />
      <GardenGenerationBlock gardenState={gardenState} featureId="nurie" onRecheck={onRecheckGardens} />
      <div className="compose-layout">
        <form className="compose-form" onSubmit={(event) => { event.preventDefault(); generate(); }} noValidate>
          <ImageAvailabilityNotice featureId="nurie" availability={generation.availability} onRetry={generation.refreshAvailability} />
          <section className="compose-card" aria-labelledby="nurie-input-title">
            <div className="compose-card__heading">
              <div>
                <h2 id="nurie-input-title">ぬりえの題材を入力</h2>
              </div>
              <span className="compose-badge">下書き</span>
            </div>

            <ComposeField id={NURIE_FIELD_IDS.theme} error={inputError}>
              {(control) => (
                <>
                  <span>テーマ <small>必須</small></span>
                  <em>描くものの名前だけを書きます。</em>
                  <textarea
                    {...control}
                    value={theme}
                    onChange={(event) => editInput(() => setTheme(event.currentTarget.value))}
                    placeholder="例：ぞう"
                    disabled={generation.busy}
                    required
                    spellCheck="false"
                  />
                </>
              )}
            </ComposeField>

            <ComposeField id={NURIE_FIELD_IDS.target_age} error={inputError}>
              {(control) => (
                <>
                  <span>対象年齢 <small>必須</small></span>
                  <em>線の太さと細かさはこの年齢に合わせます。</em>
                  <select
                    {...control}
                    value={targetAge}
                    onChange={(event) => editInput(() => setTargetAge(event.currentTarget.value))}
                    disabled={generation.busy}
                    required
                  >
                    <option value="">選んでください</option>
                    {NURIE_AGES.map((age) => <option key={age} value={age}>{age}</option>)}
                  </select>
                </>
              )}
            </ComposeField>

            <p className="compose-privacy" id="nurie-privacy-note">
              入力内容は確認後、生成時に送信します。入力はURLやブラウザストレージへ保存せず、ページ・園・ログイン状態を切り替えると失われます。保存した生成結果はAI結果の履歴から再取得できます。入力がある間の画面移動・園切替は破棄前に確認します。児童の氏名や顔など、個人を特定する情報は入力しないでください。
            </p>
            {check.phase === "input" ? (
              <div className="compose-check-actions">
                <button
                  className="compose-secondary form-primary-button"
                  type="button"
                  disabled={generation.busy}
                  onClick={() => setCheck((current) => reduceNurieCheck(current, {
                    type: "continue",
                    draft: { theme, targetAge },
                  }))}
                >
                  確認へ進む
                </button>
              </div>
            ) : null}
          </section>

          {check.phase === "privacy" ? (
            <ComposePrivacyCheck
              screen="nurie"
              notice={{ text: "テーマに児童の氏名、連絡先、顔や姿を特定できる内容が含まれていないか確認してください。確認して続けるだけでは送信しません。生成ボタンを押すと入力を送信します。", whenHintsFound: "keep" }}
              inputs={[theme, targetAge]}
              disabled={generation.busy}
              onConfirm={() => setCheck((current) => reduceNurieCheck(current, { type: "confirm" }))}
              titleRef={privacyTitleRef}
              onBack={backToInput}
            />
          ) : null}

          {check.phase === "confirmed" ? (
            <section className="compose-card" role="status" aria-labelledby="nurie-confirmed-title">
              <h2 ref={confirmedTitleRef} tabIndex={-1} id="nurie-confirmed-title">入力内容を確認しました</h2>
              <p className="compose-privacy">{generation.availability === "available" ? "下の生成ボタンで入力を送信し、ぬりえを作成します。" : "利用できる状態になるまで、生成は始まりません。"}</p>
            </section>
          ) : null}

          {generation.availability === "available" ? (
            <section className="compose-policy" aria-labelledby="nurie-availability-title">
              <h2 id="nurie-availability-title">確認してから、ぬりえを1枚生成します</h2>
              <p className="compose-policy__text">対象年齢に合わせた白地の線画を作成します。生成画像は下書きとして確認し、PNGでダウンロードできます。</p>
            </section>
          ) : null}

          <section className="compose-submit-card" aria-labelledby="nurie-generate-title">
            <div>
              <h2 id="nurie-generate-title">ぬりえの生成</h2>
              <p id="nurie-generation-note" className="compose-submit-card__note">{generationGuide.note}</p>
            </div>
            <button className="compose-generate form-primary-button" type="submit" disabled={!canGenerate} aria-disabled={!canGenerate} aria-describedby="nurie-generation-note">
              <JellyLabel icon="draw">{generationGuide.button}</JellyLabel>
            </button>
          </section>
        </form>
        <ImageGenerationResultPanel featureId="nurie" generation={generation} />
      </div>
      <ComposeLeaveDialog {...imageLeaveDialogCopy.nurie} destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} />
    </>
  );
}
