import type { LockableComposeLeaveDialogCopy } from "../compose-leave.js";
import type { TextRunCopy } from "../text-generation/run-view.js";
import type { StructuredComposeCopy } from "../text-generation/structured-definition.js";

export const gekiLeaveDialogCopy = {
  prefix: "geki",
  navigationLead: "この画面から移動すると",
  discardedInput: "入力した条件と台本の未保存の編集",
  afterDiscard: "生成後の台本の下書きは、保存済みと表示された内容まで残り、実行結果から開き直せます。必要な変更が保存されたことを確認してください。",
  lockedNotice: "保存・復元などの操作が終わってから移動できます。",
} as const satisfies LockableComposeLeaveDialogCopy;

export const gekiRunCopy: TextRunCopy = {
  checking: "劇脚本の実行状況を確認しています…",
  running: "劇脚本を生成しています…",
  empty: "台本が空でした。テーマや人数を確認してください。",
  refused: "この入力では台本を生成できませんでした。テーマや補足を見直してください。",
  failed: "台本の生成に失敗しました。時間をおいて再生成してください。",
  cancelled: "台本の生成は取り消されました。",
  draft: "AIの下書きを取得しました。配役と台本を確認して編集してください。",
  unreadableDraft: "台本の項目を確認できませんでした。本文を推測して取り込むことはできません。",
  unknownEnding: "台本の結果を確認できませんでした。",
};

export const gekiComposeCopy: StructuredComposeCopy = {
  inputHeading: "劇の条件を入力",
  inputNote: "生成ボタンを押すと入力内容を送信します。生成した台本の下書きは自動で保存されます。送信した条件は、AI結果の一覧から見直せます。子どもの名前など個人情報は書かないでください。",
  privacyNotice: "入力に子どもの名前など不要な個人情報が含まれていないか確認してください。確認後、生成ボタンを押すと入力した条件を送信します。",
  readyMessage: "生成ボタンから台本の下書きを作れます。内容の確認や修正は人が行います。",
  originalHeading: "AIが生成したままの台本",
  generateHeading: "劇脚本の生成",
  generateNote: "確認した条件を送信します。再生成すると新しい台本の下書きを作ります。前の下書きは実行結果の一覧から開けます。",
  generateButton: "劇脚本を生成",
  regenerateButton: "劇脚本を再生成",
};
