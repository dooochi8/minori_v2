import { KOTOBA_TEXT_MAX_LENGTH, kotobaInputToWire, parseKotobaInput, parseKotobaOutput, type KotobaInputField } from "@minori/contracts";

import type { TextComposeDefinition } from "../text-generation/compose-definition.js";

export const kotobaCompose: TextComposeDefinition<"kotoba", KotobaInputField> = {
  featureId: "kotoba",
  inputs: {
    situation: {
      label: "言いたくなった言葉や困っている状況",
      hint: "どちらか片方だけでもかまいません。子どもの名前は書かないでください。",
      placeholder: "例：早く靴をはいて！／片づけの声かけを聞いてくれない",
      required: true,
      multiline: true,
      maxLength: KOTOBA_TEXT_MAX_LENGTH,
    },
    age: {
      label: "年齢",
      hint: "書くと、その年齢に合わせた言い方を考えます。",
      placeholder: "例：3歳",
      required: false,
      multiline: false,
      maxLength: KOTOBA_TEXT_MAX_LENGTH,
    },
  },
  toRequest(values) {
    const parsed = parseKotobaInput(values);
    return parsed.kind === "accepted" ? { kind: "accepted", input: kotobaInputToWire(parsed.value) } : parsed;
  },
  parseOutput: parseKotobaOutput,
  outputMaxLength: KOTOBA_TEXT_MAX_LENGTH,
  copy: {
    inputHeading: "言葉や状況を入力",
    inputNote: "生成ボタンを押すと入力内容を送信します。生成後の下書きは自動保存します。生成前の編集と未保存の変更は、画面移動・園切替の前に確認してください。",
    privacyNotice: "入力に子どもの名前など不要な個人情報が含まれていないか確認してください。確認後、生成ボタンを押すと入力した言葉や状況と年齢を送信します。",
    manualHeading: "言い方を編集",
    generateHeading: "言い方の生成",
    generateNote: "確認した言葉や状況と年齢を送信します。再生成すると、直した項目だけを新しい下書きへ引き継ぎ、ほかの項目は新しい結果に替わります。AIの原文は別に確認できます。",
    generateButton: "言い方を生成",
    regenerateButton: "言い方を再生成",
    leaveDiscards: "入力した言葉や状況・年齢と未保存の編集",
    run: {
      checking: "言い方の実行状況を確認しています…",
      running: "言い方を生成しています…",
      empty: "言い方の本文が空でした。もう一度生成するか、言葉や状況を少し足してみてください。",
      refused: "この入力では言い方を生成できませんでした。言葉や状況を見直してください。",
      failed: "言い方の生成に失敗しました。時間をおいて再生成してください。",
      cancelled: "言い方の生成は取り消されました。",
      draft: "AIの下書きを取得しました。目の前の子どもに合うか確認して編集してください。",
      unreadableDraft: "3つの言い方とポイントを確認できませんでした。本文を推測して取り込むことはできません。",
      unknownEnding: "言い方の結果を確認できませんでした。",
    },
  },
};
