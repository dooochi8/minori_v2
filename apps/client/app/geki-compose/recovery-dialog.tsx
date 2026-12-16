import { useModalDialog } from "../platform/use-modal-dialog.js";

export function GekiRecoveryDialog({ onStay, onDiscard, error }: {
  readonly onStay: () => void;
  readonly onDiscard: () => void;
  readonly error: string | null;
}) {
  const { dialogRef, initialFocusRef: stayRef } = useModalDialog();
  return <dialog ref={dialogRef} className="compose-leave-dialog" aria-labelledby="geki-recovery-title" aria-describedby="geki-recovery-description" onCancel={(event) => { event.preventDefault(); onStay(); }}>
    <h2 id="geki-recovery-title">受付不明を解除しますか？</h2>
    <p id="geki-recovery-description">前回の生成が受付済みだった場合、次の生成で重複して実行されることがあります。解除は前回の生成の取消ではありません。受付不明の情報だけを解除し、次の生成は生成ボタンを押したときに始めます。</p>
    {error !== null ? <p role="alert">{error}</p> : null}
    <div className="compose-leave-dialog__actions">
      <button ref={stayRef} className="compose-leave-dialog__stay" type="button" onClick={onStay}>解除せず戻る</button>
      <button className="compose-leave-dialog__discard" type="button" onClick={onDiscard}>解除する</button>
    </div>
  </dialog>;
}
