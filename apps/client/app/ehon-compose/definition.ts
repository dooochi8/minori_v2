import { EHON_DETAIL_MAX_LENGTH, EHON_LOOKING_FOR_MAX_LENGTH, ehonInputToWire, parseEhonInput, type EhonInputField } from "@minori/contracts";

import { blankTextInputs, textComposeRequest, textInputError, textInputIds, type TextComposeInputPart } from "../text-generation/compose-definition.js";
import type { StructuredComposeDefinition } from "../text-generation/structured-definition.js";

const inputPart: TextComposeInputPart<EhonInputField> = {
  inputs: {
    looking_for: {
      label: "どんな絵本を探しているか",
      hint: "題材、伝えたいこと、子どもの好きなものなど。子どもの名前と、病気や障害の診断名は書かないでください。",
      placeholder: "例：雨の日が楽しみになる絵本",
      required: true,
      multiline: true,
      maxLength: EHON_LOOKING_FOR_MAX_LENGTH,
    },
    age: {
      label: "年齢",
      hint: "年齢がまざるときは「1〜3歳児」のように、下の年齢から書いてください。",
      placeholder: "例：3歳児",
      required: false,
      multiline: false,
      maxLength: EHON_DETAIL_MAX_LENGTH,
    },
    scene: {
      label: "使う場面",
      hint: "朝の会、午睡の前、行事の前など。",
      placeholder: "例：午睡の前",
      required: false,
      multiline: false,
      maxLength: EHON_DETAIL_MAX_LENGTH,
      besidePrevious: true,
    },
  },
  toRequest(values) {
    const parsed = parseEhonInput(values);
    return parsed.kind === "accepted" ? { kind: "accepted", input: ehonInputToWire(parsed.value) } : parsed;
  },
};

export const ehonCompose: StructuredComposeDefinition<"ehon", EhonInputField> & Pick<TextComposeInputPart<EhonInputField>, "inputs"> = {
  featureId: "ehon",
  inputs: inputPart.inputs,
  fieldIds: textInputIds("ehon", inputPart.inputs),
  firstField: "looking_for",
  blankInput: blankTextInputs(inputPart.inputs),
  request(input) {
    const request = textComposeRequest(inputPart, input);
    if (request.kind === "accepted") return request;
    return { kind: "rejected", error: textInputError(inputPart, input) ?? { field: request.field, message: "入力内容を確認してください。" } };
  },
  runCopy: {
    checking: "絵本の実行状況を確認しています…",
    running: "ウェブで絵本を探して、確かめています…",
    empty: "条件に合い、ウェブ検索で確かめられた絵本が見つかりませんでした。題材を短い言葉にするか、年齢や使う場面を変えて、もう一度探してください。",
    refused: "この入力では絵本を探せませんでした。探している絵本の書き方を見直してください。",
    failed: "絵本を確かめられませんでした。確かめられない本は出しません。言葉を変えるか、時間をおいて、もう一度探してください。",
    cancelled: "絵本探しは取り消されました。",
    draft: "ウェブ検索で確かめられた絵本の下書きを取得しました。「確かめたページ」を開き、書名・作者・出版社が合っているか、園の子どもに合うかを確かめてください。",
    unreadableDraft: "絵本の下書きを読み取れませんでした。もう一度探してください。",
    unknownEnding: "絵本探しの結果を確認できませんでした。",
  },
  leaveDialog: {
    prefix: "ehon",
    navigationLead: "この画面から移動すると",
    discardedInput: "入力した絵本の条件と下書きの未保存の編集",
    afterDiscard: "生成後の下書きは、保存済みと表示された内容まで残り、実行結果から開き直せます。必要な変更が保存されたことを確認してください。",
    lockedNotice: "保存・復元などの操作が終わってから移動できます。",
  },
  copy: {
    inputHeading: "絵本の条件を入力",
    inputNote: "生成ボタンを押すと入力内容を送信し、入力をもとにした言葉でウェブを検索します。生成後の下書きは自動保存しますが、入力した条件は保存されません。",
    privacyNotice: "入力に子どもの名前や診断名など不要な個人情報が含まれていないか確認してください。確認後、生成ボタンを押すと、入力した条件を送信し、入力をもとにした言葉でウェブを検索します。",
    readyMessage: "生成ボタンから絵本を探せます。本が合うかの確認は人が行います。",
    originalHeading: "AIが生成したままの結果",
    generateHeading: "絵本を探す",
    generateNote: "確認した条件を送信します。もう一度探すと、新しい下書きを作ります。前の下書きは実行結果の一覧から開けます。",
    generateButton: "絵本を探す",
    regenerateButton: "絵本をもう一度探す",
  },
};
