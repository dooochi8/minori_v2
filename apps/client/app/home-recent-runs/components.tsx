import "./styles.css";

import { Link } from "react-router";
import { ScreenLink } from "../screen-transition";

import { featureLabel, runStateChip } from "../ai-results/labels";
import { formatAiRunUpdatedAt, type AiRunHistoryItem } from "../ai-results/model";
import { aiRunDetailPath, aiRunHistoryPath } from "../ai-results/paths";
import type { HomeHistoryView } from "../home-history";
import { LineIcon, featureIconName } from "../line-icon";
import { SkippedRowsNote } from "../skipped-rows-note";

export const HOME_RECENT_RUNS_LIMIT = 3;

export type HomeRecentRunsView =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "error"; title: string; retry: boolean }>
  | Readonly<{ kind: "empty" }>
  | Readonly<{ kind: "ready"; items: readonly AiRunHistoryItem[]; skipped: number }>;

function newestFirst(left: AiRunHistoryItem, right: AiRunHistoryItem): number {
  if (left.updatedAt !== right.updatedAt) return left.updatedAt > right.updatedAt ? -1 : 1;
  return left.runId > right.runId ? -1 : 1;
}

export function homeRecentRunsView(history: HomeHistoryView): HomeRecentRunsView {
  if (history.kind !== "ready") return history;
  const items = [...history.page.items].sort(newestFirst).slice(0, HOME_RECENT_RUNS_LIMIT);
  const skipped = history.page.skippedIds.length;
  return items.length === 0 && skipped === 0 ? { kind: "empty" } : { kind: "ready", items, skipped };
}

export function HomeRecentRuns({ organizationId, history, onRetry }: { readonly organizationId: string; readonly history: HomeHistoryView; readonly onRetry: () => void }) {
  return <HomeRecentRunsPanel organizationId={organizationId} view={homeRecentRunsView(history)} onRetry={onRetry} />;
}

export function HomeRecentRunsPanel({ organizationId, view, onRetry }: { readonly organizationId: string; readonly view: HomeRecentRunsView; readonly onRetry: () => void }) {
  return (
    <section className="card home-recent" aria-labelledby="home-recent-title">
      <div className="home-recent__heading">
        <h2 id="home-recent-title">最近のAI結果</h2>
        <Link className="home-recent__all" to={aiRunHistoryPath(organizationId)} aria-label="AI結果をすべて見る">すべて見る</Link>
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
        <>
          {view.items.length === 0 ? null : (
            <ul className="home-recent__list">
              {view.items.map((item) => <RecentRun item={item} key={item.runId} />)}
            </ul>
          )}
          <SkippedRowsNote count={view.skipped} name="結果" />
        </>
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
