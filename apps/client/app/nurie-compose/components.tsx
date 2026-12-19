import { useState } from "react";

import { Link } from "react-router";

import { AiResultMessage, RunStateSummary } from "../ai-results/components";
import { ImageAvailabilityNotice } from "../image-generation/availability-notice";
import { ImageGenerationPlaceholder } from "../image-generation/components";
import { useImageGeneration } from "../image-generation/hooks";
import { imageGenerationGuide, imageLeaveDialogCopy } from "../image-generation/copy";
import { imageGenerationSituation } from "../image-generation/model";

import { NURIE_AGES, NURIE_TEXT_MAX_LENGTH } from "@minori/contracts";

import { GardenSelector } from "../garden-selector";
import { selectedGardenSuspensions, type GardenState } from "../garden-model";
import { ComposeLeaveDialog, useComposeLeaveGuard } from "../compose-leave-guard";
import { GenerationProgress } from "../generation-progress";
import { nurieNavigationDiscardsInput } from "./model";
import { createNurieCheckState, reduceNurieCheck } from "./phases";

export function NurieComposeForm({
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
  const [theme, setTheme] = useState("");
  const [targetAge, setTargetAge] = useState("");
  const [check, setCheck] = useState(createNurieCheckState);
  const generation = useImageGeneration({ featureId: "nurie", organizationId: gardenState.selectedGardenId, userId,
    suspendedFeatureIds: selectedGardenSuspensions(gardenState),
    ...(onUnauthorized ? { onUnauthorized } : {}) });
  const canRegenerate = generation.action === "regenerate";
  const needsRefresh = generation.state.kind === "failed" && generation.runId !== null;
  const generationGuide = imageGenerationGuide("nurie", imageGenerationSituation({ busy: generation.busy, runCheck: needsRefresh, availability: generation.availability, canRegenerate }));
  const canGenerate = generation.availability === "available" && check.phase === "ready" &&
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

            <label className="compose-field" htmlFor="nurie-theme">
              <span>テーマ <small>必須</small></span>
              <em>描くものの名前だけを書きます。</em>
              <textarea
                id="nurie-theme"
                value={theme}
                onChange={(event) => editInput(() => setTheme(event.currentTarget.value))}
                placeholder="例：ぞう"
                disabled={generation.busy}
                maxLength={NURIE_TEXT_MAX_LENGTH * 2}
                required
                spellCheck="false"
              />
            </label>

            <label className="compose-field" htmlFor="nurie-target-age">
              <span>対象年齢 <small>必須</small></span>
              <em>線の太さと細かさはこの年齢に合わせます。</em>
              <select
                id="nurie-target-age"
                value={targetAge}
                onChange={(event) => editInput(() => setTargetAge(event.currentTarget.value))}
                disabled={generation.busy}
                required
              >
                <option value="">選んでください</option>
                {NURIE_AGES.map((age) => <option key={age} value={age}>{age}</option>)}
              </select>
            </label>

            <p className="compose-privacy" id="nurie-privacy-note">
              入力内容は確認後、生成時に送信します。入力はURLやブラウザストレージへ保存せず、ページ・園・ログイン状態を切り替えると失われます。保存した生成結果はAI結果の履歴から再取得できます。入力がある間の画面移動・園切替は破棄前に確認します。児童の氏名や顔など、個人を特定する情報は入力しないでください。
            </p>
            {check.error !== null ? <p className="form-message form-message--error" role="alert">{check.error}</p> : null}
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
            <section className="compose-card" aria-labelledby="nurie-privacy-title">
              <div className="compose-card__heading">
                <div>
                  <h2 id="nurie-privacy-title">個人情報の確認</h2>
                </div>
              </div>
              <p className="compose-privacy">テーマに児童の氏名、連絡先、顔や姿を特定できる内容が含まれていないか確認してください。確認して続けるだけでは送信しません。生成ボタンを押すと入力を送信します。</p>
              <div className="compose-check-actions">
                <button className="compose-secondary form-primary-button" type="button" disabled={generation.busy} onClick={() => setCheck((current) => reduceNurieCheck(current, { type: "confirm" }))}>
                  確認して続ける
                </button>
                <button className="compose-copy" type="button" disabled={generation.busy} onClick={() => setCheck((current) => reduceNurieCheck(current, { type: "back" }))}>
                  入力に戻る
                </button>
              </div>
            </section>
          ) : null}

          {check.phase === "ready" ? (
            <section className="compose-card" role="status" aria-labelledby="nurie-confirmed-title">
              <h2 id="nurie-confirmed-title">入力内容を確認しました</h2>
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
              {generationGuide.button}
            </button>
          </section>
        </form>
        <div className="compose-layout__result nurie-compose-result" data-busy={generation.busy || undefined} aria-live="polite" aria-busy={generation.busy}>
          {generation.generating ? <GenerationProgress label="画像を作っています" /> : null}
          {generation.generating ? <ImageGenerationPlaceholder /> : null}
          {generation.state.kind === "submitting" ? <AiResultMessage title="ぬりえの生成を受け付けています">送信を確認しています。重複して送信する必要はありません。</AiResultMessage> : null}
          {generation.state.kind === "loading" ? <AiResultMessage title="保存した実行結果を確認しています…">現在の園と本人の結果を取得しています。</AiResultMessage> : null}
          {generation.state.kind === "ready" ? <>
            {generation.state.run.status === "succeeded" && generation.state.run.result?.kind === "image" ? <h2 className="image-generation-heading">保存したぬりえ</h2> : null}
            <RunStateSummary run={generation.state.run} />
            <button className="compose-copy" type="button" onClick={generation.refresh} disabled={generation.busy && generation.state.observing}>状態を再確認</button>
          </> : null}
          {generation.state.kind === "unknown" ? <AiResultMessage title="実行の成否を確認できません">同じ入力を再送せず、状態やAI結果の履歴を確認してください。
            {generation.state.runId !== null ? <button className="compose-copy" type="button" onClick={generation.refresh}>状態を再確認</button> : null}
            <Link className="compose-history-link" to="/runs">AI結果の履歴を開く</Link>
          </AiResultMessage> : null}
          {generation.state.kind === "failed" ? <AiResultMessage title="生成を開始できませんでした" tone="error">{generation.state.message}
            {generation.runId === null ? null : <><p>元の実行状態を再確認してから、再生成してください。入力内容は保持しています。</p><button className="compose-copy" type="button" onClick={generation.refresh}>状態を再確認</button></>}
          </AiResultMessage> : null}
        </div>
      </div>
      <ComposeLeaveDialog {...imageLeaveDialogCopy.nurie} destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} />
    </>
  );
}
