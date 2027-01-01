import "./styles.css";

import { Link } from "react-router";
import { ScreenLink } from "../screen-transition";

import type { AiRunHistoryState, AiRunPageError } from "../ai-results/hooks";
import { useAiRunHistory } from "../ai-results/hooks";
import { canRetryHistory, featureLabel, historyErrorTitle, runStateChip } from "../ai-results/labels";
import { formatAiRunUpdatedAt, NO_AI_RUN_HISTORY_FILTER, type AiRunHistoryItem } from "../ai-results/model";
import { aiRunDetailPath } from "../ai-results/paths";
import { LineIcon, featureIconName } from "../line-icon";

export const HOME_RECENT_RUNS_LIMIT = 3;

export type HomeRecentRunsView =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "error"; title: string; retry: boolean }>
  | Readonly<{ kind: "empty" }>
  | Readonly<{ kind: "ready"; items: readonly AiRunHistoryItem[] }>;

function newestFirst(left: AiRunHistoryItem, right: AiRunHistoryItem): number {
  if (left.updatedAt !== right.updatedAt) return left.updatedAt > right.updatedAt ? -1 : 1;
  return left.runId > right.runId ? -1 : 1;
}

function errorView(reason: AiRunPageError): HomeRecentRunsView {
  switch (reason) {
    case "unauthorized":
    case "identity_mismatch":
      return { kind: "loading" };
    case "consent_required":
      return { kind: "error", title: historyErrorTitle(reason), retry: true };
    case "unavailable":
    case "invalid":
    case "not_found":
    case "forbidden":
    case "identity_unavailable":
      return { kind: "error", title: historyErrorTitle(reason), retry: canRetryHistory(reason) };
  }
}

export function homeRecentRunsView(state: AiRunHistoryState): HomeRecentRunsView {
  if (state.kind === "loading") return { kind: "loading" };
  if (state.kind === "error") return errorView(state.reason);
  const items = [...state.page.items].sort(newestFirst).slice(0, HOME_RECENT_RUNS_LIMIT);
  return items.length === 0 ? { kind: "empty" } : { kind: "ready", items };
}

export function HomeRecentRuns({
  organizationId,
  userId,
  onUnauthorized,
}: {
  readonly organizationId: string;
  readonly userId: string;
  readonly onUnauthorized: () => void;
}) {
  const history = useAiRunHistory({ enabled: true, organizationId, userId, filter: NO_AI_RUN_HISTORY_FILTER, onUnauthorized, onConsentRequired: onUnauthorized });
  return <HomeRecentRunsPanel view={homeRecentRunsView(history.state)} onRetry={history.refresh} />;
}

export function HomeRecentRunsPanel({ view, onRetry }: { readonly view: HomeRecentRunsView; readonly onRetry: () => void }) {
  return (
    <section className="card home-recent" aria-labelledby="home-recent-title">
      <div className="home-recent__heading">
        <h2 id="home-recent-title">最近のAI結果</h2>
        <Link className="home-recent__all" to="/runs" aria-label="AI結果をすべて見る">すべて見る</Link>
      </div>
      <p className="sr-only" role="status">{view.kind === "loading" ? "履歴を読み込んでいます…" : ""}</p>
      {view.kind === "loading" ? (
        <ul className="home-recent__list" aria-hidden="true">
          {Array.from({ length: HOME_RECENT_RUNS_LIMIT }, (_, index) => (
            <li className="home-recent__placeholder" key={index}><span className="skeleton" /></li>
          ))}
        </ul>
      ) : view.kind === "error" ? (
        <div className="home-recent__message" role="alert">
          <p>{view.title}</p>
          {view.retry ? <button className="secondary-button" type="button" onClick={onRetry}>もう一度取得する</button> : null}
        </div>
      ) : view.kind === "empty" ? (
        <p className="home-recent__message">まだAI結果がありません</p>
      ) : (
        <ul className="home-recent__list">
          {view.items.map((item) => <RecentRun item={item} key={item.runId} />)}
        </ul>
      )}
    </section>
  );
}

function RecentRun({ item }: { readonly item: AiRunHistoryItem }) {
  const state = runStateChip(item);
  return (
    <li>
      <ScreenLink className="home-recent__link" to={aiRunDetailPath(item.runId, item.organizationId)} transition="forward">
        <span className="home-recent__icon" data-ai-app={item.featureId}><LineIcon name={featureIconName(item.featureId)} /></span>
        <span className="home-recent__body">
          <strong>{item.title ?? featureLabel(item.featureId)}</strong>
          <span className="home-recent__meta">
            {item.title === null ? null : <span>{featureLabel(item.featureId)}</span>}
            <time dateTime={item.updatedAt}>{formatAiRunUpdatedAt(item.updatedAt)}</time>
          </span>
        </span>
        <span className="chip" data-tone={state.tone}>{state.label}</span>
      </ScreenLink>
    </li>
  );
}
