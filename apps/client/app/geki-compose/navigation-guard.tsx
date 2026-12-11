import { useCallback, useRef, useState } from "react";
import { useBlocker, type BlockerFunction } from "react-router";

import { useBeforeUnloadPrompt } from "../platform/use-before-unload-prompt.js";
import { useModalDialog } from "../platform/use-modal-dialog.js";

import { gekiNavigationDiscardsInput } from "./model";

type GekiLocation = { pathname: string; search: string };

export function useGekiNavigationGuard({
  hasInput,
  selectedGardenId,
  onSelectGarden,
  isPlannedRunPush,
  onDiscard,
}: {
  readonly hasInput: boolean;
  readonly selectedGardenId: string;
  readonly onSelectGarden: (gardenId: string) => void;
  readonly isPlannedRunPush: (current: GekiLocation, next: GekiLocation) => boolean;
  readonly onDiscard: () => void;
}) {
  const [pendingGardenId, setPendingGardenId] = useState<string | null>(null);
  const leavingGarden = useRef(false);
  const shouldBlock = useCallback<BlockerFunction>(({ currentLocation, nextLocation, historyAction }) => (
    !leavingGarden.current && !(historyAction === "PUSH" && isPlannedRunPush(currentLocation, nextLocation))
      && hasInput && gekiNavigationDiscardsInput(currentLocation, nextLocation)
  ), [hasInput, isPlannedRunPush]);
  const blocker = useBlocker(shouldBlock);

  useBeforeUnloadPrompt(hasInput);

  function chooseGarden(gardenId: string) {
    if (gardenId === selectedGardenId) return;
    if (hasInput) {
      setPendingGardenId(gardenId);
      return;
    }
    onSelectGarden(gardenId);
  }

  function stay() {
    setPendingGardenId(null);
    if (blocker.state === "blocked") blocker.reset();
  }

  function leave() {
    if (blocker.state === "blocked") {
      setPendingGardenId(null);
      onDiscard();
      blocker.proceed();
    } else if (pendingGardenId !== null) {
      setPendingGardenId(null);
      leavingGarden.current = true;
      onDiscard();
      onSelectGarden(pendingGardenId);
    }
  }

  return {
    chooseGarden,
    stay,
    leave,
    pending: blocker.state === "blocked" ? "navigation" as const
      : pendingGardenId !== null ? "garden" as const : null,
  };
}

export function GekiLeaveDialog({
  destination,
  onStay,
  onLeave,
}: {
  readonly destination: "navigation" | "garden";
  readonly onStay: () => void;
  readonly onLeave: () => void;
}) {
  const { dialogRef, initialFocusRef: stayRef } = useModalDialog();

  return (
    <dialog
      ref={dialogRef}
      className="geki-leave-dialog"
      aria-labelledby="geki-leave-title"
      aria-describedby="geki-leave-description"
      onCancel={(event) => {
        event.preventDefault();
        onStay();
      }}
    >
      <h2 id="geki-leave-title">入力内容を破棄しますか？</h2>
      <p id="geki-leave-description">
        {destination === "garden" ? "園を切り替えると" : "この画面から移動すると"}、入力した条件と台本の編集が失われます。劇脚本の下書きはまだ保存されません。必要な内容はコピーしてから移動してください。
      </p>
      <div className="geki-leave-dialog__actions">
        <button ref={stayRef} className="geki-leave-dialog__stay" type="button" onClick={onStay}>
          編集を続ける
        </button>
        <button className="geki-leave-dialog__discard" type="button" onClick={onLeave}>
          {destination === "garden" ? "破棄して園を切り替える" : "破棄して移動"}
        </button>
      </div>
    </dialog>
  );
}

export function GekiRecoveryDialog({ onStay, onDiscard, error }: {
  readonly onStay: () => void;
  readonly onDiscard: () => void;
  readonly error: string | null;
}) {
  const { dialogRef, initialFocusRef: stayRef } = useModalDialog();
  return <dialog ref={dialogRef} className="geki-leave-dialog" aria-labelledby="geki-recovery-title" aria-describedby="geki-recovery-description" onCancel={(event) => { event.preventDefault(); onStay(); }}>
    <h2 id="geki-recovery-title">受付不明を解除しますか？</h2>
    <p id="geki-recovery-description">前回の生成が受付済みだった場合、次の生成で重複して実行されることがあります。解除は前回の生成の取消ではありません。受付不明の情報だけを解除し、次の生成は生成ボタンを押したときに始めます。</p>
    {error !== null ? <p role="alert">{error}</p> : null}
    <div className="geki-leave-dialog__actions">
      <button ref={stayRef} className="geki-leave-dialog__stay" type="button" onClick={onStay}>解除せず戻る</button>
      <button className="geki-leave-dialog__discard" type="button" onClick={onDiscard}>解除する</button>
    </div>
  </dialog>;
}
