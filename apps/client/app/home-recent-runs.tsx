import "./home-recent-runs.css";

import { Link } from "react-router";

import type { AiRunHistoryState } from "./ai-results/hooks";
import { useAiRunHistory } from "./ai-results/hooks";
import { featureLabel, runStateLabel } from "./ai-results/labels";
import { formatAiRunUpdatedAt, NO_AI_RUN_HISTORY_FILTER, type AiRunHistoryItem } from "./ai-results/model";
import { aiRunDetailPath } from "./ai-results/paths";
import { LineIcon, featureIconName } from "./line-icon";

export const HOME_RECENT_RUNS_LIMIT = 3;

export type HomeRecentRunsView =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "error" }>
  | Readonly<{ kind: "empty" }>
  | Readonly<{ kind: "ready"; items: readonly AiRunHistoryItem[] }>;

export function homeRecentRunsView(state: AiRunHistoryState, organizationId: string, userId: string): HomeRecentRunsView {
  if (state.kind === "loading") return { kind: "loading" };
  if (state.kind === "error") return { kind: "error" };
  if (state.page.organizationId !== organizationId || state.page.userId !== userId) return { kind: "loading" };
  const items = state.page.items.slice(0, HOME_RECENT_RUNS_LIMIT);
  return items.length === 0 ? { kind: "empty" } : { kind: "ready", items };
}

type ChipTone = "ok" | "warn" | "error" | "muted";

export function recentRunTone(item: Pick<AiRunHistoryItem, "status" | "settlementStatus">): ChipTone {
  if (item.settlementStatus === "reconciliation_pending") return "warn";
  switch (item.status) {
    case "succeeded": return item.settlementStatus === "settled" ? "ok" : "warn";
    case "failed": return "error";
    case "cancelled": return "muted";
    case "queued":
    case "running":
    case "streaming": return "warn";
  }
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
  const history = useAiRunHistory({ enabled: true, organizationId, userId, filter: NO_AI_RUN_HISTORY_FILTER, onUnauthorized });
  return <HomeRecentRunsPanel view={homeRecentRunsView(history.state, organizationId, userId)} onRetry={history.refresh} />;
}

export function HomeRecentRunsPanel({ view, onRetry }: { readonly view: HomeRecentRunsView; readonly onRetry: () => void }) {
  return (
    <section className="card home-recent" aria-labelledby="home-recent-title">
      <div className="home-recent__heading">
        <h2 id="home-recent-title">最近のAI結果</h2>
        <Link className="home-recent__all" to="/runs" aria-label="AI結果をすべて見る">すべて見る</Link>
      </div>
      {view.kind === "loading" ? (
        <>
          <p className="sr-only" role="status">履歴を読み込んでいます…</p>
          <ul className="home-recent__list" aria-hidden="true">
            {Array.from({ length: HOME_RECENT_RUNS_LIMIT }, (_, index) => (
              <li className="home-recent__placeholder" key={index}><span className="skeleton" /></li>
            ))}
          </ul>
        </>
      ) : view.kind === "error" ? (
        <div className="home-recent__message" role="alert">
          <p>AI結果を取得できません</p>
          <button className="secondary-button" type="button" onClick={onRetry}>もう一度取得する</button>
        </div>
      ) : view.kind === "empty" ? (
        <p className="home-recent__message">まだAI結果がありません</p>
      ) : (
        <ul className="home-recent__list" aria-label="最近のAI結果">
          {view.items.map((item) => (
            <li key={item.runId}>
              <Link className="home-recent__link" to={aiRunDetailPath(item.runId, item.organizationId)}>
                <span className="home-recent__icon" data-ai-app={item.featureId}><LineIcon name={featureIconName(item.featureId)} /></span>
                <span className="home-recent__body">
                  <strong>{item.title ?? featureLabel(item.featureId)}</strong>
                  <span className="home-recent__meta">
                    {item.title === null ? null : <span>{featureLabel(item.featureId)}</span>}
                    <time dateTime={item.updatedAt}>{formatAiRunUpdatedAt(item.updatedAt)}</time>
                  </span>
                </span>
                <span className="chip" data-tone={recentRunTone(item)}>{runStateLabel(item)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
