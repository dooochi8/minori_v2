import { useCallback, useEffect, useRef, useState } from "react";
import { useBlocker, type BlockerFunction } from "react-router";

import { yourokuNavigationDiscardsInput } from "./model";

export function useYourokuNavigationGuard({
  hasInput,
  locked,
  canLeave,
  selectedGardenId,
  onSelectGarden,
  allowRunChange,
  onDiscard,
}: {
  readonly hasInput: boolean;
  readonly locked: boolean;
  readonly canLeave: () => boolean;
  readonly onDiscard: () => void;
  readonly allowRunChange: (currentSearch: string, nextSearch: string, action: string) => boolean;
  readonly selectedGardenId: string;
  readonly onSelectGarden: (gardenId: string) => void;
}) {
  const [pendingGardenId, setPendingGardenId] = useState<string | null>(null);
  const committingGarden = useRef(false);
  const shouldBlock = useCallback<BlockerFunction>(({ currentLocation, nextLocation, historyAction }) => (
    (hasInput || locked) && !committingGarden.current && yourokuNavigationDiscardsInput(currentLocation, nextLocation)
      && !(currentLocation.pathname === nextLocation.pathname && allowRunChange(currentLocation.search, nextLocation.search, historyAction))
  ), [hasInput, locked, allowRunChange]);
  const blocker = useBlocker(shouldBlock);

  useEffect(() => {
    if (!hasInput) return;
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [hasInput]);

  function chooseGarden(gardenId: string) {
    if (gardenId === selectedGardenId) return;
    if (hasInput || !canLeave()) {
      setPendingGardenId(gardenId);
      return;
    }
    committingGarden.current = true;
    onSelectGarden(gardenId);
  }

  function stay() {
    setPendingGardenId(null);
    if (blocker.state === "blocked") blocker.reset();
  }

  function leave() {
    if (!canLeave()) return;
    if (blocker.state === "blocked") {
      setPendingGardenId(null);
      onDiscard();
      blocker.proceed();
    } else if (pendingGardenId !== null) {
      setPendingGardenId(null);
      committingGarden.current = true;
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

export function YourokuLeaveDialog({
  destination,
  locked,
  onStay,
  onLeave,
}: {
  readonly destination: "navigation" | "garden";
  readonly locked: boolean;
  readonly onStay: () => void;
  readonly onLeave: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stayRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement;
    dialog.showModal();
    stayRef.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="youroku-leave-dialog"
      aria-labelledby="youroku-leave-title"
      aria-describedby="youroku-leave-description"
      onCancel={(event) => {
        event.preventDefault();
        onStay();
      }}
    >
      <h2 id="youroku-leave-title">入力内容を破棄しますか？</h2>
      <p id="youroku-leave-description">
        {destination === "garden" ? "園を切り替えると" : "この編集画面から移動すると"}、入力した学年・今年のエピソード・前年度記録と、保存前の編集が失われます。生成後の保存済み下書きは実行結果から開き直せます。保存が終わっているか確認してください。
      </p>
      {locked ? <p role="status">保存などの操作が終わるまで移動をお待ちください。</p> : null}
      <div className="youroku-leave-dialog__actions">
        <button ref={stayRef} className="youroku-leave-dialog__stay" type="button" onClick={onStay}>
          編集を続ける
        </button>
        <button className="youroku-leave-dialog__discard" disabled={locked} type="button" onClick={onLeave}>
          {destination === "garden" ? "破棄して園を切り替える" : "破棄して移動"}
        </button>
      </div>
    </dialog>
  );
}
