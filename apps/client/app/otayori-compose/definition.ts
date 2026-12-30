import { OTAYORI_AUDIENCES, OTAYORI_DETAIL_MAX_LENGTH, OTAYORI_LETTER_TYPES, OTAYORI_NOTICE, OTAYORI_TEXT_MAX_LENGTH, otayoriInputToWire, parseOtayoriInput, parseOtayoriOutput, type OtayoriInputField } from "@minori/contracts";

import type { TextComposeDefinition } from "../text-generation/compose-definition.js";

export const otayoriCompose: TextComposeDefinition<"otayori", OtayoriInputField> = {
  featureId: "otayori",
  inputs: {
    letter_type: {
      label: "種類",
      hint: "行事・事務の案内を選ぶと、日時・場所・持ち物の欄が出ます。",
      required: true,
      choices: OTAYORI_LETTER_TYPES,
    },
    message: {
      label: "伝えたいこと",
      hint: "箇条書きでもかまいません。子どもの名前は書かないでください。",
      placeholder: "例：園庭で落ち葉を集めて、大きな山を作った",
      required: true,
      multiline: true,
      maxLength: OTAYORI_TEXT_MAX_LENGTH,
    },
    date_time: {
      label: "日時",
      hint: "未定なら空のままにしてください。",
      placeholder: "例：10月16日 9時集合",
      required: false,
      multiline: false,
      maxLength: OTAYORI_DETAIL_MAX_LENGTH,
      shownWhen: { input: "letter_type", is: OTAYORI_NOTICE },
    },
    place: {
      label: "場所",
      hint: "集合場所も書けます。",
      placeholder: "例：ひだまり公園",
      required: false,
      multiline: false,
      maxLength: OTAYORI_DETAIL_MAX_LENGTH,
      besidePrevious: true,
      shownWhen: { input: "letter_type", is: OTAYORI_NOTICE },
    },
    belongings: {
      label: "持ち物",
      hint: "いらないときは「なし」と書いてください。",
      placeholder: "例：お弁当、水筒、レジャーシート",
      required: false,
      multiline: false,
      maxLength: OTAYORI_DETAIL_MAX_LENGTH,
      shownWhen: { input: "letter_type", is: OTAYORI_NOTICE },
    },
    audience: {
      label: "宛先",
      hint: "宛先に合わせて書き分けます。",
      required: false,
      choices: OTAYORI_AUDIENCES,
    },
    season: {
      label: "月や季節",
      hint: "季節のあいさつに使います。",
      placeholder: "例：10月",
      required: false,
      multiline: false,
      maxLength: OTAYORI_DETAIL_MAX_LENGTH,
      besidePrevious: true,
    },
  },
  toRequest(values) {
    const parsed = parseOtayoriInput(values);
    return parsed.kind === "accepted" ? { kind: "accepted", input: otayoriInputToWire(parsed.value) } : parsed;
  },
  parseOutput: parseOtayoriOutput,
  outputMaxLength: OTAYORI_TEXT_MAX_LENGTH,
  copy: {
    inputHeading: "お便りの材料を入力",
    inputNote: "生成ボタンを押すと入力内容を送信します。生成後の下書きは自動保存します。生成前の編集と未保存の変更は、画面移動・園切替の前に確認してください。",
    privacyNotice: "入力に子どもの名前など不要な個人情報が含まれていないか確認してください。確認後、生成ボタンを押すと、「お便りの材料を入力」に出ている欄の内容を送信します。",
    manualHeading: "お便りを編集",
    generateHeading: "お便りの生成",
    generateNote: "確認したお便りの材料を送信します。再生成すると、直した項目だけを新しい下書きへ引き継ぎ、ほかの項目は新しい結果に替わります。AIの原文は別に確認できます。",
    generateButton: "お便りを生成",
    regenerateButton: "お便りを再生成",
    leaveDiscards: "入力したお便りの材料と未保存の編集",
    run: {
      checking: "お便りの実行状況を確認しています…",
      running: "お便りを生成しています…",
      empty: "お便りの本文が空でした。もう一度生成するか、伝えたいことを少し足してみてください。",
      refused: "この入力ではお便りを生成できませんでした。伝えたいことを見直してください。",
      failed: "お便りの生成に失敗しました。時間をおいて再生成してください。",
      cancelled: "お便りの生成は取り消されました。",
      draft: "AIの下書きを取得しました。「出す前に確かめること」を見て、事実と違うところを直してください。",
      unreadableDraft: "題名と本文、出す前に確かめることを確認できませんでした。本文を推測して取り込むことはできません。",
      unknownEnding: "お便りの結果を確認できませんでした。",
    },
  },
};
