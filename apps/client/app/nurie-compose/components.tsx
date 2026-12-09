import { useState } from "react";

import { Link } from "react-router";

import { AiResultMessage, RunStateSummary } from "../ai-results/components";
import { useImageGeneration } from "../image-generation/hooks";

import { NURIE_AGES, NURIE_TEXT_MAX_LENGTH } from "@minori/contracts";

import { GardenSelector } from "../garden-selector";
import type { GardenState } from "../garden-model";
import { NurieLeaveDialog, useNurieNavigationGuard } from "./navigation-guard";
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
    ...(onUnauthorized ? { onUnauthorized } : {}) });
  const canRegenerate = generation.action === "regenerate";
  const needsRefresh = generation.state.kind === "failed" && generation.runId !== null;
  const canGenerate = generation.availability === "available" && check.phase === "ready" &&
    !generation.busy && generation.action !== null;
  const navigation = useNurieNavigationGuard({
    hasInput: theme.length > 0 || targetAge.length > 0,
    selectedGardenId: gardenState.selectedGardenId,
    onSelectGarden,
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
      <form className="nurie-compose-form" onSubmit={(event) => { event.preventDefault(); generate(); }} noValidate>
        <section className="nurie-compose-card nurie-compose-card--inputs" aria-labelledby="nurie-input-title">
          <div className="nurie-compose-card__heading">
            <div>
              <p className="step-label">NURIE</p>
              <h2 id="nurie-input-title">ぬりえの題材を入力</h2>
            </div>
            <span className="nurie-compose-badge">下書き</span>
          </div>

          <label className="nurie-compose-field" htmlFor="nurie-theme">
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

          <label className="nurie-compose-field" htmlFor="nurie-target-age">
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

          <p className="nurie-compose-privacy" id="nurie-privacy-note">
            入力内容は確認後、生成時に送信します。入力はURLやブラウザストレージへ保存せず、ページ・園・ログイン状態を切り替えると失われます。保存した生成結果はAI結果の履歴から再取得できます。入力がある間の画面移動・園切替は破棄前に確認します。児童の氏名や顔など、個人を特定する情報は入力しないでください。
          </p>
          {check.error !== null ? <p className="form-message form-message--error" role="alert">{check.error}</p> : null}
          {check.phase === "input" ? (
            <div className="nurie-compose-check-actions">
              <button
                className="nurie-compose-secondary form-primary-button"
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
          <section className="nurie-compose-card" aria-labelledby="nurie-privacy-title">
            <div className="nurie-compose-card__heading">
              <div>
                <p className="step-label">PRIVACY</p>
                <h2 id="nurie-privacy-title">個人情報の確認</h2>
              </div>
            </div>
            <p className="nurie-compose-privacy">テーマに児童の氏名、連絡先、顔や姿を特定できる内容が含まれていないか確認してください。確認して続けるだけでは送信しません。生成ボタンを押すと入力を送信します。</p>
            <div className="nurie-compose-check-actions">
              <button className="nurie-compose-secondary form-primary-button" type="button" disabled={generation.busy} onClick={() => setCheck((current) => reduceNurieCheck(current, { type: "confirm" }))}>
                確認して続ける
              </button>
              <button className="nurie-compose-copy" type="button" disabled={generation.busy} onClick={() => setCheck((current) => reduceNurieCheck(current, { type: "back" }))}>
                入力に戻る
              </button>
            </div>
          </section>
        ) : null}

        {check.phase === "ready" ? (
          <section className="nurie-compose-card" role="status" aria-labelledby="nurie-confirmed-title">
            <h2 id="nurie-confirmed-title">入力内容を確認しました</h2>
            <p className="nurie-compose-privacy">{generation.availability === "available" ? "下の生成ボタンで入力を送信し、ぬりえを作成します。" : "利用できる状態になるまで、生成は始まりません。"}</p>
          </section>
        ) : null}

        <section className="nurie-compose-policy" aria-labelledby="nurie-availability-title">
          <p className="step-label">GENERATION</p>
          <h2 id="nurie-availability-title">{generation.availability === "available" ? "確認してから、ぬりえを1枚生成します" : generation.availability === "loading" ? "利用できる状態か確認しています…" : generation.availability === "unavailable" ? "この機能はまだ公開されていません" : "利用できる状態か確認できません"}</h2>
          <p className="nurie-compose-policy__text">{generation.availability === "available" ? "対象年齢に合わせた白地の線画を作成します。生成画像は下書きとして確認し、PNGでダウンロードできます。" : "入力と個人情報の確認まで進められます。利用可能と確認できるまで生成は始まりません。"}</p>
          {generation.availability === "error" ? <button className="nurie-compose-copy" type="button" onClick={generation.refreshAvailability}>利用状態を再確認</button> : null}
        </section>

        <section className="nurie-compose-submit-card" aria-labelledby="nurie-generate-title">
          <div>
            <p className="step-label">GENERATION</p>
            <h2 id="nurie-generate-title">ぬりえの生成</h2>
            <p id="nurie-generation-note">{generation.busy ? "生成結果を確認しています。重複して送信しないで、このままお待ちください。" : needsRefresh ? "下の「状態を再確認」で元の実行を確認してから、再生成してください。入力内容は保持しています。" : canRegenerate ? "同じテーマや変更した内容で、別の画像を生成できます。再生成は新しい実行として記録されます。" : "入力と個人情報の確認後に実行できます。生成した画像の内容を必ず確認してください。"}</p>
          </div>
          <button className="nurie-compose-generate form-primary-button" type="submit" disabled={!canGenerate} aria-disabled={!canGenerate} aria-describedby="nurie-generation-note">
            {generation.busy ? "生成しています…" : needsRefresh ? "状態の再確認が必要です" : generation.availability !== "available" ? "ぬりえを生成（準備中）" : canRegenerate ? "別のぬりえを生成" : "ぬりえを生成"}
          </button>
        </section>
      </form>
      <div className="nurie-compose-result" aria-live="polite" aria-busy={generation.busy}>
        {generation.state.kind === "submitting" ? <AiResultMessage title="ぬりえの生成を受け付けています">送信を確認しています。重複して送信する必要はありません。</AiResultMessage> : null}
        {generation.state.kind === "loading" ? <AiResultMessage title="保存した実行結果を確認しています…">現在の園と本人の結果を取得しています。</AiResultMessage> : null}
        {generation.state.kind === "ready" ? <>
          <RunStateSummary run={generation.state.run} />
          <button className="nurie-compose-copy" type="button" onClick={generation.refresh} disabled={generation.busy && generation.state.observing}>状態を再確認</button>
        </> : null}
        {generation.state.kind === "unknown" ? <AiResultMessage title="実行の成否を確認できません">同じ入力を再送せず、状態やAI結果の履歴を確認してください。
          {generation.state.runId !== null ? <button className="nurie-compose-copy" type="button" onClick={generation.refresh}>状態を再確認</button> : null}
          <Link className="nurie-compose-back" to="/runs">AI結果の履歴を開く</Link>
        </AiResultMessage> : null}
        {generation.state.kind === "failed" ? <AiResultMessage title="生成を開始できませんでした" tone="error">{generation.state.message}
          {generation.runId === null ? null : <><p>元の実行状態を再確認してから、再生成してください。入力内容は保持しています。</p><button className="nurie-compose-copy" type="button" onClick={generation.refresh}>状態を再確認</button></>}
        </AiResultMessage> : null}
      </div>
      {navigation.pending !== null ? (
        <NurieLeaveDialog destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} />
      ) : null}
    </>
  );
}
