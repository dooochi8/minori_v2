import { ASOBI_DETAIL_MAX_LENGTH, ASOBI_TEXT_MAX_LENGTH, asobiInputToWire, parseAsobiInput, parseAsobiOutput, type AsobiInputField } from "@minori/contracts";

import type { TextComposeDefinition } from "../text-generation/compose-definition.js";

export const asobiCompose: TextComposeDefinition<"asobi", AsobiInputField> = {
  featureId: "asobi",
  inputs: {
    age: {
      label: "年齢",
      hint: "年齢がまざるときは、いちばん下の年齢も書いてください。",
      placeholder: "例：3歳児",
      required: true,
      multiline: false,
      maxLength: ASOBI_DETAIL_MAX_LENGTH,
    },
    place: {
      label: "場所",
      hint: "室内、園庭など。広さも書くと、合う遊びになります。",
      placeholder: "例：保育室",
      required: true,
      multiline: false,
      maxLength: ASOBI_DETAIL_MAX_LENGTH,
      besidePrevious: true,
    },
    group_size: {
      label: "人数",
      hint: "一緒に遊ぶ子どもの、おおよその人数です。",
      placeholder: "例：20人",
      required: true,
      multiline: false,
      maxLength: ASOBI_DETAIL_MAX_LENGTH,
    },
    tools: {
      label: "使える道具",
      hint: "書いていない道具が要るときは、下書きにそう書きます。",
      placeholder: "例：新聞紙、ビニールテープ",
      required: false,
      multiline: false,
      maxLength: ASOBI_DETAIL_MAX_LENGTH,
      besidePrevious: true,
    },
    aim: {
      label: "ねらいや今の様子",
      hint: "発散したい、落ち着きたい、協力したいなど。アレルギーや配慮が要ることも書けます。子どもの名前や診断名は書かないでください。",
      placeholder: "例：雨で外に出られず、体を動かして発散したい",
      required: false,
      multiline: true,
      maxLength: ASOBI_DETAIL_MAX_LENGTH,
    },
  },
  toRequest(values) {
    const parsed = parseAsobiInput(values);
    return parsed.kind === "accepted" ? { kind: "accepted", input: asobiInputToWire(parsed.value) } : parsed;
  },
  parseOutput: parseAsobiOutput,
  outputMaxLength: ASOBI_TEXT_MAX_LENGTH,
  copy: {
    inputHeading: "遊びの条件を入力",
    inputNote: "生成ボタンを押すと入力内容を送信します。生成後の下書きは自動保存します。生成前の編集と未保存の変更は、画面移動・園切替の前に確認してください。",
    privacyNotice: "入力に子どもの名前など不要な個人情報が含まれていないか確認してください。確認後、生成ボタンを押すと入力した年齢・場所・人数・使える道具・ねらいや今の様子を送信します。",
    manualHeading: "遊びの案を編集",
    generateHeading: "遊びの案の生成",
    generateNote: "確認した条件を送信します。再生成すると、直した項目だけを新しい下書きへ引き継ぎ、ほかの項目は新しい結果に替わります。直した遊びが残ったときは、「安全の注意」がその遊びに合っているかを確かめてください。AIの原文は別に確認できます。",
    generateButton: "遊びの案を生成",
    regenerateButton: "遊びの案を再生成",
    leaveDiscards: "入力した遊びの条件と未保存の編集",
    run: {
      checking: "遊びの案の実行状況を確認しています…",
      running: "遊びの案を生成しています…",
      empty: "遊びの案の本文が空でした。もう一度生成するか、ねらいや今の様子を少し足してみてください。",
      refused: "この入力では遊びの案を生成できませんでした。条件の書き方を見直してください。",
      failed: "遊びの案の生成に失敗しました。入力が長いときは短くして、時間をおいて再生成してください。",
      cancelled: "遊びの案の生成は取り消されました。",
      draft: "AIの下書きを取得しました。遊ぶ前に「安全の注意」を読み、子どもの様子と場所に合わせて直してください。「（入力にない道具）」と書かれた物は、用意できるかを確かめてください。遊びを直したら、「安全の注意」も合わせて直してください。",
      unreadableDraft: "3つの遊びと安全の注意を確認できませんでした。本文を推測して取り込むことはできません。",
      unknownEnding: "遊びの案の結果を確認できませんでした。",
    },
  },
};
