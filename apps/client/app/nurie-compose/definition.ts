import { NURIE_AGES, NURIE_TEXT_MAX_LENGTH, parseNurieInput, type NurieInputField } from "@minori/contracts";

import type { ImageComposeDefinition } from "../image-generation/compose-definition.js";

export const nurieCompose: ImageComposeDefinition<NurieInputField> = {
  featureId: "nurie",
  inputs: {
    theme: {
      label: "テーマ",
      hint: "描くものの名前だけを書きます。",
      placeholder: "例：ぞう",
      required: true,
      multiline: true,
      maxLength: NURIE_TEXT_MAX_LENGTH,
    },
    target_age: {
      label: "対象年齢",
      hint: "線の太さと細かさはこの年齢に合わせます。",
      required: true,
      choices: NURIE_AGES,
    },
  },
  toRequest(values) {
    const parsed = parseNurieInput(values);
    return parsed.kind === "accepted" ? { kind: "accepted", input: values } : parsed;
  },
  needsRunCheck: ({ state, runId }) => state.kind === "failed" && runId !== null,
  noteDescribesInputs: false,
  confirmedCanGoBack: false,
  confirmedHeadingWidth: "card",
  copy: {
    inputHeading: "ぬりえの題材を入力",
    privacyNotice: "テーマに児童の氏名、連絡先、顔や姿を特定できる内容が含まれていないか確認してください。確認して続けるだけでは送信しません。生成ボタンを押すと入力を送信します。",
    confirmedMessage: "下の生成ボタンで入力を送信し、ぬりえを作成します。",
    policyHeading: "確認してから、ぬりえを1枚生成します",
    policyText: "対象年齢に合わせた白地の線画を作成します。生成画像は下書きとして確認し、PNGでダウンロードできます。",
    generateHeading: "ぬりえの生成",
  },
};
