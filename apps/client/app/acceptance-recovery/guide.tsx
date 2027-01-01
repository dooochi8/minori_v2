import type { ReactNode } from "react";
import { Link } from "react-router";

import type { ImageRecovery, TextRecovery } from "./table.js";

interface RecoveryAction {
  readonly locked: boolean;
  readonly onPress: () => void;
}

export function TextRecoveryGuide({ recovery, actionClassName = "compose-secondary", confirm, release }: {
  readonly recovery: TextRecovery | null;
  readonly actionClassName?: "compose-secondary" | "compose-copy";
  readonly confirm: RecoveryAction;
  readonly release: RecoveryAction;
}) {
  if (recovery === null) return null;
  const confirmable = recovery.operations.includes("confirm");
  const releasable = recovery.operations.includes("release");
  return (
    <>
      {recovery.notes.map((note) => <p key={note}>{note}</p>)}
      {confirmable || releasable ? (
        <div className="compose-check-actions">
          {confirmable ? <button className={actionClassName} type="button" disabled={confirm.locked} onClick={confirm.onPress}>受付状況を確認</button> : null}
          {releasable ? <button className={confirmable ? "compose-copy" : actionClassName} type="button" disabled={release.locked} onClick={release.onPress}>受付不明を解除</button> : null}
        </div>
      ) : null}
    </>
  );
}

export function ImageRecoveryGuide({ recovery, onRecheckRun, children }: { readonly recovery: ImageRecovery; readonly onRecheckRun: () => void; readonly children?: ReactNode }) {
  return (
    <>
      {recovery.message ?? children}
      {recovery.operations.includes("recheck_run") ? <button className="compose-copy" type="button" onClick={onRecheckRun}>状態を再確認</button> : null}
      {recovery.operations.includes("open_history") ? <Link className="compose-history-link" to="/runs">AI結果の履歴を開く</Link> : null}
    </>
  );
}
