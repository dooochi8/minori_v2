import { Link } from "react-router";

import { HOME_AI_NOTICE_TONE, type HomeAiNotice } from "../home-ai-status";

export const HOME_NOTICE_TITLE_ID = "home-ai-notice-title";

export function HomeNotice({ notice, retrying, onRetry }: {
  readonly notice: HomeAiNotice | null;
  readonly retrying: boolean;
  readonly onRetry: () => void;
}) {
  return (
    <div className="home-notice" role="status">
      {notice === null ? null : (
        <div className="home-notice__body" data-tone={HOME_AI_NOTICE_TONE[notice.kind]}>
          <strong id={HOME_NOTICE_TITLE_ID} tabIndex={-1}>{notice.title}</strong>
          <p>{notice.body}</p>
          {notice.kind === "status_failed" ? (
            <button type="button" aria-disabled={retrying} onClick={onRetry}>{retrying ? "確認しています…" : "もう一度確認する"}</button>
          ) : null}
          {notice.links.map(({ label, path }) => <Link key={path} className="home-notice__link" to={path}>{label}</Link>)}
        </div>
      )}
    </div>
  );
}
