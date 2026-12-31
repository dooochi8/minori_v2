import { DENWA_DETAIL_MAX_LENGTH, DENWA_PARENT_STATES, DENWA_TEXT_MAX_LENGTH, denwaInputToWire, parseDenwaInput, parseDenwaOutput, type DenwaInputField } from "@minori/contracts";

import type { TextComposeDefinition } from "../text-generation/compose-definition.js";

export const denwaCompose: TextComposeDefinition<"denwa", DenwaInputField> = {
  featureId: "denwa",
  inputs: {
    purpose: {
      label: "電話の用件",
      hint: "何のための電話かを、名前を入れずにひとことで書いてください。急ぐけがや体調の変化のときは、台本を待たず、園の決まりの対応を先にしてください。",
      placeholder: "例：園庭で転んで、ひざをすりむいたことの報告",
      required: true,
      multiline: false,
      maxLength: DENWA_DETAIL_MAX_LENGTH,
    },
    facts: {
      label: "伝える事実",
      hint: "分かっていることだけを書いてください。箇条書きでもかまいません。子どもや保護者の名前は書かないでください。",
      placeholder: "例：10時半ごろ、園庭で走っていて転んだ。水で洗って、ばんそうこうを貼った",
      required: true,
      multiline: true,
      maxLength: DENWA_TEXT_MAX_LENGTH,
    },
    parent_state: {
      label: "保護者の様子",
      hint: "選ぶと、その様子に合わせた話し方にします。",
      required: false,
      choices: DENWA_PARENT_STATES,
    },
    avoid: {
      label: "避けたいこと",
      hint: "言わないようにしたい言い方や話題を書いてください。事実は省きません。",
      placeholder: "例：「たいしたことはない」",
      required: false,
      multiline: false,
      maxLength: DENWA_DETAIL_MAX_LENGTH,
      besidePrevious: true,
    },
  },
  toRequest(values) {
    const parsed = parseDenwaInput(values);
    return parsed.kind === "accepted" ? { kind: "accepted", input: denwaInputToWire(parsed.value) } : parsed;
  },
  parseOutput: parseDenwaOutput,
  outputMaxLength: DENWA_TEXT_MAX_LENGTH,
  copy: {
    inputHeading: "電話の内容を入力",
    inputNote: "生成ボタンを押すと入力内容を送信します。生成後の下書きは自動保存します。生成前の編集と未保存の変更は、画面移動・園切替の前に確認してください。",
    privacyNotice: "入力に子どもや保護者の名前など不要な個人情報が含まれていないか確認してください。確認後、生成ボタンを押すと入力した用件・事実・保護者の様子・避けたいことを送信します。",
    manualHeading: "電話の台本を編集",
    generateHeading: "電話の台本の生成",
    generateNote: "確認した電話の内容を送信します。再生成すると、直した項目だけを新しい下書きへ引き継ぎ、ほかの項目は新しい結果に替わります。AIの原文は別に確認できます。",
    generateButton: "電話の台本を生成",
    regenerateButton: "電話の台本を再生成",
    leaveDiscards: "入力した電話の内容と未保存の編集",
    run: {
      checking: "電話の台本の実行状況を確認しています…",
      running: "電話の台本を生成しています…",
      empty: "電話の台本の本文が空でした。もう一度生成するか、伝える事実を少し足してみてください。",
      refused: "この入力では電話の台本を生成できませんでした。用件と伝える事実を見直してください。",
      failed: "電話の台本の生成に失敗しました。伝える事実が長いときは短くして、時間をおいて再生成してください。",
      cancelled: "電話の台本の生成は取り消されました。",
      draft: "AIの下書きを取得しました。頭を打ったなど急ぐかもしれないときは、台本を直す前に、園の決まりの対応を先にしてください。電話をかける前に、事実と違うところや、園で決めていない約束がないかを確かめて直してください。電話では、相手が保護者の方かを先に確かめ、「お子さん」は名前に読み替えてください。",
      unreadableDraft: "最初のひとことと台本、答え方、持ち帰ることを確認できませんでした。本文を推測して取り込むことはできません。",
      unknownEnding: "電話の台本の結果を確認できませんでした。",
    },
  },
};
