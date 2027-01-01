import type { TextFeatureId } from "@minori/contracts";

import { useModalDialog } from "../platform/use-modal-dialog.js";
import type { AcceptanceRelease } from "./use-release.js";

const RELEASE_FAILED = "受付不明の情報を解除できませんでした。ブラウザの保存設定を確認してください。解除前の状態を保持しています。";

function ReleaseDialog({ featureId, release, locked }: { readonly featureId: TextFeatureId; readonly release: AcceptanceRelease; readonly locked: boolean }) {
  const { dialogRef, initialFocusRef } = useModalDialog();
  return (
    <dialog ref={dialogRef} className="compose-dialog" aria-labelledby={`${featureId}-recovery-title`} aria-describedby={`${featureId}-recovery-description`} onCancel={(event) => { event.preventDefault(); release.stay(); }}>
      <h2 id={`${featureId}-recovery-title`}>受付不明を解除しますか？</h2>
      <p id={`${featureId}-recovery-description`}>前回の生成が受付済みだった場合、次の生成で重複して実行されることがあります。解除は前回の生成の取消ではありません。受付不明の情報だけを解除し、次の生成は生成ボタンを押したときに始めます。</p>
      {release.failed ? <p role="alert">{RELEASE_FAILED}</p> : null}
      <div className="compose-dialog__actions">
        <button ref={initialFocusRef} className="compose-dialog__stay" type="button" onClick={release.stay}>解除せず戻る</button>
        <button className="compose-dialog__discard" type="button" disabled={locked} onClick={release.release}>解除する</button>
      </div>
    </dialog>
  );
}

export function AcceptanceReleaseDialog({ featureId, release, locked = false }: { readonly featureId: TextFeatureId; readonly release: AcceptanceRelease; readonly locked?: boolean }) {
  return release.asking ? <ReleaseDialog featureId={featureId} release={release} locked={locked} /> : null;
}
