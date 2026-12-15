import { useComposeLeaveGuard } from "../compose-leave-guard";
import { useModalDialog } from "../platform/use-modal-dialog.js";

import { seisakuNavigationDiscardsInput } from "./model";

import type { LockableComposeLeaveDialogCopy } from "../compose-leave";

export const seisakuLeaveDialogCopy = {
  prefix: "seisaku",
  navigationLead: "この編集画面から移動すると",
  discardedInput: "入力した素材・年齢・季節と未保存の編集",
  afterDiscard: "生成後の下書きは、保存済みと表示された内容まで残ります。必要な変更が保存されたことを確認してください。",
  lockedNotice: "保存・復元などの操作が終わってから移動できます。",
} as const satisfies LockableComposeLeaveDialogCopy;

export function useSeisakuNavigationGuard({
  hasUnsavedWork,
  selectedGardenId,
  onSelectGarden,
  isNavigationLocked,
  isPlannedRunPush,
  onDiscard,
}: {
  readonly hasUnsavedWork: boolean;
  readonly selectedGardenId: string;
  readonly onSelectGarden: (gardenId: string) => void;
  readonly isNavigationLocked: () => boolean;
  readonly isPlannedRunPush: (current: { pathname: string; search: string }, next: { pathname: string; search: string }) => boolean;
  readonly onDiscard: () => void;
}) {
  return useComposeLeaveGuard({
    hasInput: hasUnsavedWork,
    selectedGardenId,
    onSelectGarden,
    discardsInput: (current, next, historyAction) => (
      !(historyAction === "PUSH" && isPlannedRunPush(current, next)) && seisakuNavigationDiscardsInput(current, next)
    ),
    isLocked: isNavigationLocked,
    canLeave: () => !isNavigationLocked(),
    onDiscard,
  });
}

export function SeisakuRecoveryDialog({ onStay, onDiscard, locked, error }: {
  readonly onStay: () => void;
  readonly onDiscard: () => void;
  readonly locked: boolean;
  readonly error: string | null;
}) {
  const { dialogRef, initialFocusRef: stayRef } = useModalDialog();
  return <dialog ref={dialogRef} className="seisaku-leave-dialog" aria-labelledby="seisaku-recovery-title" aria-describedby="seisaku-recovery-description" onCancel={(event) => { event.preventDefault(); onStay(); }}>
    <h2 id="seisaku-recovery-title">受付不明を解除しますか？</h2>
    <p id="seisaku-recovery-description">前回の生成が受付済みだった場合、次の生成で重複して実行されることがあります。解除は前回の生成の取消ではありません。受付不明の情報だけを解除し、次の生成は生成ボタンを押したときに始めます。</p>
    {error !== null ? <p role="alert">{error}</p> : null}
    <div className="seisaku-leave-dialog__actions">
      <button ref={stayRef} className="seisaku-leave-dialog__stay" type="button" onClick={onStay}>解除せず戻る</button>
      <button className="seisaku-leave-dialog__discard" type="button" disabled={locked} onClick={onDiscard}>解除する</button>
    </div>
  </dialog>;
}
