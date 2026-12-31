import { HIYARI_DETAIL_MAX_LENGTH, HIYARI_INJURIES, HIYARI_TEXT_MAX_LENGTH, hiyariInputToWire, parseHiyariInput, parseHiyariOutput, type HiyariInputField } from "@minori/contracts";

import type { TextComposeDefinition } from "../text-generation/compose-definition.js";

export const hiyariCompose: TextComposeDefinition<"hiyari", HiyariInputField> = {
  featureId: "hiyari",
  inputs: {
    occurred_at: {
      label: "起きた日時",
      hint: "分かる範囲で書いてください。",
      placeholder: "例：6月12日 10時20分ごろ",
      required: true,
      multiline: false,
      maxLength: HIYARI_DETAIL_MAX_LENGTH,
    },
    place: {
      label: "起きた場所",
      hint: "保育室、園庭、散歩の道などを書いてください。",
      placeholder: "例：園庭のブランコの前",
      required: true,
      multiline: false,
      maxLength: HIYARI_DETAIL_MAX_LENGTH,
      besidePrevious: true,
    },
    situation: {
      label: "何が起きそうだったか、そのときの状況",
      hint: "見たことと体調の変化を、起きた順に書いてください。子どもや職員の名前は書かず、「4歳児」「担任」のように書いてください。だれのことか分かる病気や家庭のことは、出来事に関係があるときだけ書いてください。",
      placeholder: "例：ブランコの前を、ボールを追いかけた子どもが横切り、ぶつかりそうになった",
      required: true,
      multiline: true,
      maxLength: HIYARI_TEXT_MAX_LENGTH,
    },
    injury: {
      label: "けがの有無",
      hint: "小さなけがも「けがあり」です。確かめる前なら「まだ分からない」を選んでください。",
      required: true,
      choices: HIYARI_INJURIES,
    },
    children: {
      label: "子どもの年齢と人数",
      hint: "名前は書かないでください。",
      placeholder: "例：4歳児2人",
      required: false,
      multiline: false,
      maxLength: HIYARI_DETAIL_MAX_LENGTH,
      besidePrevious: true,
    },
    response: {
      label: "その場でしたこと",
      hint: "声をかけた、手当てをしたなど、したことだけを書いてください。",
      placeholder: "例：近くにいた職員が声をかけて止め、けががないかを見た",
      required: false,
      multiline: true,
      maxLength: HIYARI_DETAIL_MAX_LENGTH,
    },
  },
  toRequest(values) {
    const parsed = parseHiyariInput(values);
    return parsed.kind === "accepted" ? { kind: "accepted", input: hiyariInputToWire(parsed.value) } : parsed;
  },
  parseOutput: parseHiyariOutput,
  outputMaxLength: HIYARI_TEXT_MAX_LENGTH,
  copy: {
    inputHeading: "ヒヤリハットの出来事を入力",
    inputNote: "生成ボタンを押すと入力内容を送信します。生成後の下書きは自動保存します。生成前の編集と未保存の変更は、画面移動・園切替の前に確認してください。",
    privacyNotice: "入力に子どもや職員の名前など不要な個人情報が含まれていないか確認してください。確認後、生成ボタンを押すと入力した日時・場所・状況・けがの有無・子どもの年齢と人数・その場でしたことを送信します。",
    manualHeading: "報告の下書きを編集",
    generateHeading: "報告の下書きの生成",
    generateNote: "確認した出来事を送信します。再生成すると、直した項目だけを新しい下書きへ引き継ぎ、ほかの項目は新しい結果に替わります。AIの原文は別に確認できます。",
    generateButton: "報告の下書きを生成",
    regenerateButton: "報告の下書きを再生成",
    leaveDiscards: "入力した出来事と未保存の編集",
    run: {
      checking: "報告の下書きの実行状況を確認しています…",
      running: "報告の下書きを生成しています…",
      empty: "報告の下書きの本文が空でした。もう一度生成するか、状況を少し足してみてください。",
      refused: "この入力では報告の下書きを生成できませんでした。状況の書き方を見直してください。",
      failed: "報告の下書きの生成に失敗しました。状況が長いときは短くして、時間をおいて再生成してください。",
      cancelled: "報告の下書きの生成は取り消されました。",
      draft: "AIの下書きを取得しました。頭を打ったなど急ぐかもしれないときは、下書きを直す前に、園の決まりの対応を先にしてください。園長に出す前に、「報告の前に確かめること」を見て、事実と違うところと、「まだ確かめられていません」と書かれたところを直してください。考えられる原因は、AIの見立てです。どの子どものことか、書いた人、書いた日は入っていないので、園の決まりの方法で園長に伝えてください。「報告の前に確かめること」は、「コピー」には入れませんが、園内共有には入ります。",
      unreadableDraft: "概要と経緯、考えられる原因、手立てを確認できませんでした。本文を推測して取り込むことはできません。",
      unknownEnding: "報告の下書きの結果を確認できませんでした。",
    },
  },
};
