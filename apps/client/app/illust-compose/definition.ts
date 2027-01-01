import { ILLUST_TEXT_MAX_LENGTH, illustInputToWire, parseIllustInput, type IllustInputField } from "@minori/contracts";

import type { ImageComposeDefinition } from "../image-generation/compose-definition.js";

export const illustCompose: ImageComposeDefinition<IllustInputField> = {
  featureId: "illust",
  inputs: {
    content: {
      label: "内容",
      hint: "描く場面だけを書きます。",
      placeholder: "例：園庭の大きな木",
      required: true,
      multiline: true,
      maxLength: ILLUST_TEXT_MAX_LENGTH,
    },
    style: {
      label: "画風",
      hint: "色や線の雰囲気だけを書きます。",
      placeholder: "例：やわらかい水彩",
      required: true,
      multiline: true,
      maxLength: ILLUST_TEXT_MAX_LENGTH,
    },
  },
  toRequest(values) {
    const parsed = parseIllustInput(values);
    return parsed.kind === "accepted" ? { kind: "accepted", input: { ...illustInputToWire(parsed.value) } } : parsed;
  },
  needsRunCheck: ({ state, action }) => state.kind !== "idle" && action === null,
  noteDescribesInputs: true,
  confirmedCanGoBack: true,
  confirmedHeadingWidth: "text",
  copy: {
    inputHeading: "イラストの題材を入力",
    privacyNotice: "児童本人を再現する依頼には対応できません。作家名やキャラクター名は、色・線・質感・構図の一般的な表現に置き換えます。内容と画風に個人を特定できる情報が含まれていないか確認してください。確認して続けるだけでは送信せず、生成ボタンを押すと入力を送信します。",
    confirmedMessage: "下の生成ボタンで、確認した内容と画風を送信します。",
    policyHeading: "確認してから、イラストを1枚生成します",
    policyText: "内容と画風からイラストの下書きを作成します。保存した画像を確認し、PNGでダウンロードできます。",
    generateHeading: "イラストの生成",
  },
};
