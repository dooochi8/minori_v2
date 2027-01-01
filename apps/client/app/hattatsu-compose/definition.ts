import { HATTATSU_DETAIL_MAX_LENGTH, HATTATSU_TEXT_MAX_LENGTH, hattatsuInputToWire, parseHattatsuInput, parseHattatsuOutput, type HattatsuInputField } from "@minori/contracts";

import type { TextComposeDefinition } from "../text-generation/compose-definition.js";

export const hattatsuCompose: TextComposeDefinition<"hattatsu", HattatsuInputField> = {
  featureId: "hattatsu",
  inputs: {
    age: {
      label: "年齢",
      placeholder: "例：4歳児",
      required: true,
      multiline: false,
      maxLength: HATTATSU_DETAIL_MAX_LENGTH,
    },
    scene: {
      label: "困っている場面",
      hint: "子どもの名前と、病気や障害の診断名は書かないでください。いつ、どこで、何があったかを、見たままに書いてください。",
      placeholder: "例：片づけの時間になると、床に寝ころんで泣き、20分くらい動けなくなる",
      required: true,
      multiline: true,
      maxLength: HATTATSU_TEXT_MAX_LENGTH,
    },
    usual: {
      label: "ふだんの様子",
      hint: "好きな遊び、苦手なこと、落ち着くときなど。名前と診断名は書かないでください。",
      placeholder: "例：積み木が好きで、一人でよく集中して遊んでいる",
      required: false,
      multiline: true,
      maxLength: HATTATSU_DETAIL_MAX_LENGTH,
    },
    tried: {
      label: "これまでに試したこと",
      hint: "うまくいったことと、いかなかったことの、どちらも書けます。名前と診断名は書かないでください。",
      placeholder: "例：何度も声をかけたが、もっと大きな声で泣いた",
      required: false,
      multiline: true,
      maxLength: HATTATSU_DETAIL_MAX_LENGTH,
    },
  },
  toRequest(values) {
    const parsed = parseHattatsuInput(values);
    return parsed.kind === "accepted" ? { kind: "accepted", input: hattatsuInputToWire(parsed.value) } : parsed;
  },
  parseOutput: parseHattatsuOutput,
  outputMaxLength: HATTATSU_TEXT_MAX_LENGTH,
  confirmsEverySend: true,
  copy: {
    inputHeading: "困っている場面を入力",
    inputNote: "生成ボタンを押すと入力内容を送信します。生成後の下書きは自動保存します。生成前の編集と未保存の変更は、画面移動・園切替の前に確認してください。",
    privacyNotice: "子どもの名前と、病気や障害の診断名が入っていないか確認してください。だれのことか分かる家庭の事情も消してください。確認後、生成ボタンを押すと入力した年齢・困っている場面・ふだんの様子・これまでに試したことを送信します。",
    manualHeading: "関わり方の案を編集",
    generateHeading: "関わり方の案の生成",
    generateNote: "確認した内容を送信します。再生成すると、直した項目だけを新しい下書きへ引き継ぎ、ほかの項目は新しい結果に替わります。もう一度生成するときも、「確認へ進む」から名前や診断名がないかを確かめてください。",
    generateButton: "関わり方の案を生成",
    regenerateButton: "関わり方の案を再生成",
    leaveDiscards: "入力した場面と未保存の編集",
    run: {
      checking: "関わり方の案の実行状況を確認しています…",
      running: "関わり方の案を生成しています…",
      empty: "関わり方の案の本文が空でした。もう一度生成するか、困っている場面を少し足してみてください。",
      refused: "この入力では関わり方の案を生成できませんでした。場面の書き方を見直してください。",
      failed: "関わり方の案の生成に失敗しました。急ぐときは、生成し直さずに、119番や園長への連絡など、園の決まりの対応を先にしてください。急がないときは、時間をおいてもう一度生成してください。続くときは、場面を短くし、診断名や薬のことがあれば消してください。",
      cancelled: "関わり方の案の生成は取り消されました。",
      draft: "AIの下書きを取得しました。診断ではありません。子どもの様子に合うかを確かめて、直してから使ってください。",
      unreadableDraft: "背景と関わり方の案を読み取れませんでした。もう一度生成してください。",
      unknownEnding: "関わり方の案の結果を確認できませんでした。",
    },
  },
};
