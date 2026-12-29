import { parseSeisakuInput, parseSeisakuOutput, SEISAKU_TEXT_MAX_LENGTH, seisakuInputToWire, type SeisakuInputField } from "@minori/contracts";

import type { TextComposeDefinition } from "../text-generation/compose-definition.js";

export const seisakuCompose: TextComposeDefinition<"seisaku", SeisakuInputField> = {
  featureId: "seisaku",
  inputs: {
    source_materials: {
      label: "素材",
      hint: "園にある材料だけを書きます。",
      placeholder: "例：落ち葉、画用紙、のり",
      required: true,
      multiline: true,
      maxLength: SEISAKU_TEXT_MAX_LENGTH,
      errorMessage: "素材を入力してください。",
    },
    target_age: {
      label: "対象年齢",
      hint: "レシピはこの年齢の前提を守ります。",
      placeholder: "例：3〜4歳",
      required: true,
      multiline: false,
      maxLength: SEISAKU_TEXT_MAX_LENGTH,
      errorMessage: "対象年齢を入力してください。",
    },
    season: {
      label: "季節",
      hint: "実施する季節を書きます。",
      placeholder: "例：秋",
      required: true,
      multiline: false,
      maxLength: SEISAKU_TEXT_MAX_LENGTH,
      errorMessage: "季節を入力してください。",
      besidePrevious: true,
    },
  },
  toRequest(values) {
    const parsed = parseSeisakuInput(values);
    return parsed.kind === "accepted" ? { kind: "accepted", input: seisakuInputToWire(parsed.value) } : parsed;
  },
  parseOutput: parseSeisakuOutput,
  outputMaxLength: SEISAKU_TEXT_MAX_LENGTH,
  copy: {
    inputHeading: "製作の材料を入力",
    inputNote: "生成ボタンを押すと入力内容を送信します。生成後の下書きは自動保存します。生成前の編集と未保存の変更は、画面移動・園切替の前に確認してください。個人情報は必要最小限にしてください。",
    privacyNotice: "入力に不要な個人情報が含まれていないか確認してください。確認後、生成ボタンを押すと入力した素材・対象年齢・季節を送信します。",
    manualHeading: "レシピを編集",
    generateHeading: "製作レシピの生成",
    generateNote: "確認した素材・対象年齢・季節を送信します。再生成時は現在の編集内容を新しい下書きへ引き継ぎます。AIの原文は別に確認できます。",
    generateButton: "製作レシピを生成",
    regenerateButton: "製作レシピを再生成",
    leaveDiscards: "入力した素材・年齢・季節と未保存の編集",
    run: {
      checking: "製作レシピの実行状況を確認しています…",
      running: "製作レシピを生成しています…",
      empty: "レシピの本文が空でした。素材や条件を確認してください。",
      refused: "この入力ではレシピを生成できませんでした。素材や条件を見直してください。",
      failed: "レシピの生成に失敗しました。時間をおいて再生成してください。",
      cancelled: "レシピの生成は取り消されました。",
      draft: "AIの下書きを取得しました。内容と安全注意を確認して編集してください。",
      unreadableDraft: "9項目のレシピを確認できませんでした。本文を推測して取り込むことはできません。",
      unknownEnding: "レシピの結果を確認できませんでした。",
    },
  },
};
