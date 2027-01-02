import type { ReactNode } from "react";
import { Link } from "react-router";

import { aiRunHistoryPath } from "../ai-results/paths.js";
import { REFUSED_RUN_GUIDES, type ImageRecovery, type TextRecovery, type TextRefusedRunHandling } from "./table.js";

interface RecoveryAction {
  readonly locked: boolean;
  readonly onPress: () => void;
}

function HistoryLink({ organizationId }: { readonly organizationId: string }) {
  return <Link className="compose-history-link" to={aiRunHistoryPath(organizationId)}>AI結果の履歴を開く</Link>;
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

export function ImageRecoveryGuide({ recovery, organizationId, onRecheckRun }: { readonly recovery: ImageRecovery; readonly organizationId: string; readonly onRecheckRun: () => void }) {
  return (
    <>
      {recovery.message}
      {recovery.operations.includes("recheck_run") ? <button className="compose-copy" type="button" onClick={onRecheckRun}>状態を再確認</button> : null}
      {recovery.operations.includes("open_history") ? <HistoryLink organizationId={organizationId} /> : null}
    </>
  );
}

export function RefusedRunGuide({ handling, organizationId, onStartOver, children }: { readonly handling: TextRefusedRunHandling; readonly organizationId: string; readonly onStartOver: () => void; readonly children?: ReactNode }) {
  const { message, button, checksHistory } = REFUSED_RUN_GUIDES[handling];
  return (
    <>
      {message === null ? null : <p className="form-message form-message--error" role="alert">{message}</p>}
      <div className="compose-check-actions">
        <button className="compose-secondary" type="button" onClick={onStartOver}>{button}</button>
        {checksHistory ? <HistoryLink organizationId={organizationId} /> : null}
        {children}
      </div>
    </>
  );
}
