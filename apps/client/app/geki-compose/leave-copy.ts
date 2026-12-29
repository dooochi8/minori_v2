import type { LockableComposeLeaveDialogCopy } from "../compose-leave.js";

export const gekiLeaveDialogCopy = {
  prefix: "geki",
  navigationLead: "この画面から移動すると",
  discardedInput: "入力した条件と台本の未保存の編集",
  afterDiscard: "生成後の台本の下書きは、保存済みと表示された内容まで残り、実行結果から開き直せます。必要な変更が保存されたことを確認してください。",
  lockedNotice: "保存・復元などの操作が終わってから移動できます。",
} as const satisfies LockableComposeLeaveDialogCopy;
