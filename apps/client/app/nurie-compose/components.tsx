import { useState } from "react";

import { NURIE_AGES } from "@minori/contracts";

import { GardenSelector } from "../garden-selector";
import type { GardenState } from "../garden-model";
import { NurieLeaveDialog, useNurieNavigationGuard } from "./navigation-guard";
import { createNurieCheckState, reduceNurieCheck } from "./phases";

export function NurieComposeForm({
  gardenState,
  onSelectGarden,
  onRefreshGardens,
}: {
  readonly gardenState: Extract<GardenState, { readonly kind: "ready" }>;
  readonly onSelectGarden: (gardenId: string) => void;
  readonly onRefreshGardens: () => void;
}) {
  const [theme, setTheme] = useState("");
  const [targetAge, setTargetAge] = useState("");
  const [check, setCheck] = useState(createNurieCheckState);
  const navigation = useNurieNavigationGuard({
    hasInput: theme.length > 0 || targetAge.length > 0,
    selectedGardenId: gardenState.selectedGardenId,
    onSelectGarden,
  });

  function editInput(apply: () => void) {
    apply();
    setCheck((current) => reduceNurieCheck(current, { type: "edit" }));
  }

  return (
    <>
      <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />
      <form className="nurie-compose-form" onSubmit={(event) => event.preventDefault()} noValidate>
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
              required
            >
              <option value="">選んでください</option>
              {NURIE_AGES.map((age) => <option key={age} value={age}>{age}</option>)}
            </select>
          </label>

          <p className="nurie-compose-privacy" id="nurie-privacy-note">
            入力内容はこの画面内のメモリだけで扱います。外部送信や永続保存は行わず、ページ・園・Sessionを切り替えると失われます。入力がある間の画面移動・園切替は、破棄前に確認します。Session失効時は安全のため確認せず破棄します。個人情報は必要最小限にしてください。
          </p>
          {check.error !== null ? <p className="form-message form-message--error" role="alert">{check.error}</p> : null}
          {check.phase === "input" ? (
            <div className="nurie-compose-check-actions">
              <button
                className="nurie-compose-secondary"
                type="button"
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
            <p className="nurie-compose-privacy">入力に個人情報が含まれるときは、実行前に確認します。この画面は外部へ送信しません。</p>
            <div className="nurie-compose-check-actions">
              <button className="nurie-compose-secondary" type="button" onClick={() => setCheck((current) => reduceNurieCheck(current, { type: "confirm" }))}>
                確認して続ける
              </button>
              <button className="nurie-compose-copy" type="button" onClick={() => setCheck((current) => reduceNurieCheck(current, { type: "back" }))}>
                入力に戻る
              </button>
            </div>
          </section>
        ) : null}

        {check.phase === "unpublished" ? (
          <section className="nurie-compose-card" role="status" aria-labelledby="nurie-unpublished-title">
            <div className="nurie-compose-card__heading">
              <div>
                <p className="step-label">UNPUBLISHED</p>
                <h2 id="nurie-unpublished-title">この機能はまだ公開されていません</h2>
              </div>
            </div>
            <p className="nurie-compose-privacy">生成は始まりません。画像の表示やダウンロードはしません。公開や提出はしません。</p>
            <div className="nurie-compose-check-actions">
              <button className="nurie-compose-copy" type="button" onClick={() => setCheck((current) => reduceNurieCheck(current, { type: "back" }))}>
                入力に戻る
              </button>
            </div>
          </section>
        ) : null}

        <section className="nurie-compose-submit-card" aria-labelledby="nurie-generate-title">
          <div>
            <p className="step-label">GENERATION</p>
            <h2 id="nurie-generate-title">ぬりえの生成</h2>
            <p id="nurie-generation-note">実AI接続と生成経路は準備中です。入力内容を送信したり、架空の画像を表示したりしません。</p>
          </div>
          <button className="nurie-compose-generate" type="submit" disabled aria-disabled="true" aria-describedby="nurie-generation-note">
            ぬりえを生成（準備中）
          </button>
        </section>
      </form>
      {navigation.pending !== null ? (
        <NurieLeaveDialog destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} />
      ) : null}
    </>
  );
}
