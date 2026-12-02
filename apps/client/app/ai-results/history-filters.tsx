import { useCallback, useState } from "react";

import { AiResultMessage, featureLabel, HistoryList } from "./components";
import {
  AI_RUN_FEATURE_IDS,
  hasAiRunHistoryFilter,
  NO_AI_RUN_HISTORY_FILTER,
  type AiRunFeatureId,
  type AiRunHistoryFilter,
  type AiRunHistoryItem,
  type AiRunHistoryPage,
} from "./model";
import "./history-filters.css";

const STATE_FILTERS = [
  { value: "all", label: "すべての状態" },
  { value: "active", label: "処理中" },
  { value: "completed", label: "完了" },
  { value: "pending", label: "精算待ち・確認待ち" },
  { value: "failed", label: "失敗" },
  { value: "cancelled", label: "キャンセル" },
] as const;

type StateFilter = (typeof STATE_FILTERS)[number]["value"];

interface HistoryFilterValues {
  readonly server: AiRunHistoryFilter;
  readonly state: StateFilter;
}

const NO_FILTERS: HistoryFilterValues = { server: NO_AI_RUN_HISTORY_FILTER, state: "all" };

function matchesState(item: AiRunHistoryItem, filter: StateFilter): boolean {
  if (filter === "all") return true;
  const pending = item.settlementStatus === "reconciliation_pending" ||
    (item.status === "succeeded" && item.settlementStatus !== "settled");
  if (filter === "pending") return pending;
  if (pending) return false;
  if (filter === "completed") return item.status === "succeeded" && item.settlementStatus === "settled";
  if (filter === "active") return ["queued", "running", "streaming"].includes(item.status);
  return item.status === filter;
}

function featureFromOption(value: string): AiRunFeatureId | null {
  return AI_RUN_FEATURE_IDS.find((id) => id === value) ?? null;
}

function dateFromInput(value: string): string | null {
  return /^\d{4}-\d{2}-\d{2}$/u.test(value) ? value : null;
}

export type HistoryFilters = ReturnType<typeof useHistoryFilters>;

export function useHistoryFilters(scopeKey: string) {
  const [record, setRecord] = useState<{ readonly scopeKey: string; readonly values: HistoryFilterValues } | null>(null);
  const values = record?.scopeKey === scopeKey ? record.values : NO_FILTERS;
  const update = useCallback((change: (current: HistoryFilterValues) => HistoryFilterValues) => {
    setRecord((current) => ({
      scopeKey,
      values: change(current?.scopeKey === scopeKey ? current.values : NO_FILTERS),
    }));
  }, [scopeKey]);
  return {
    server: values.server,
    state: values.state,
    active: hasAiRunHistoryFilter(values.server) || values.state !== "all",
    setFeature: (value: string) => update((current) => ({ ...current, server: { ...current.server, featureId: featureFromOption(value) } })),
    setFrom: (value: string) => update((current) => ({ ...current, server: { ...current.server, from: dateFromInput(value) } })),
    setTo: (value: string) => update((current) => ({ ...current, server: { ...current.server, to: dateFromInput(value) } })),
    setState: (value: string) => {
      const option = STATE_FILTERS.find((item) => item.value === value);
      if (option) update((current) => ({ ...current, state: option.value }));
    },
    clear: () => update(() => NO_FILTERS),
  };
}

export function HistoryFilterControls({
  filters,
  refreshing,
  onRefresh,
}: {
  readonly filters: HistoryFilters;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
}) {
  return (
    <fieldset className="ai-history-filters" aria-describedby="history-filter-scope">
      <legend>履歴を絞り込む</legend>
      <div className="ai-history-filters__fields">
        <label htmlFor="history-feature">
          AI App
          <select id="history-feature" value={filters.server.featureId ?? "all"} onChange={(event) => filters.setFeature(event.target.value)}>
            <option value="all">すべての機能</option>
            {AI_RUN_FEATURE_IDS.map((id) => <option key={id} value={id}>{featureLabel(id)}</option>)}
          </select>
        </label>
        <label htmlFor="history-state">
          処理状態
          <select id="history-state" value={filters.state} onChange={(event) => filters.setState(event.target.value)}>
            {STATE_FILTERS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <label htmlFor="history-from">
          開始日
          <input
            id="history-from"
            type="date"
            value={filters.server.from ?? ""}
            max={filters.server.to ?? undefined}
            onChange={(event) => filters.setFrom(event.target.value)}
          />
        </label>
        <label htmlFor="history-to">
          終了日
          <input
            id="history-to"
            type="date"
            value={filters.server.to ?? ""}
            min={filters.server.from ?? undefined}
            onChange={(event) => filters.setTo(event.target.value)}
          />
        </label>
      </div>
      <div className="ai-history-filters__actions">
        <button className="secondary-button" type="button" disabled={!filters.active} onClick={filters.clear}>
          絞り込みを解除
        </button>
        <button className="secondary-button" type="button" onClick={onRefresh} disabled={refreshing}>
          最新の履歴を取得
        </button>
      </div>
    </fieldset>
  );
}

function scopeText(page: AiRunHistoryPage, filters: HistoryFilters, shown: number): string {
  const server = hasAiRunHistoryFilter(filters.server)
    ? "AI App・期間の条件に合う結果を、新しい順に表示しています。"
    : "新しい順に表示しています。";
  const state = filters.state === "all"
    ? ""
    : `処理状態は読み込み済み ${page.items.length} 件の中から絞り込み、${shown} 件が該当します。`;
  const more = page.nextCursor !== null
    ? "続きの履歴は、さらに読み込むと表示されます。"
    : "条件に合う履歴をすべて読み込みました。";
  return `${server}${state}${more}`;
}

export function FilteredHistory({
  page,
  filters,
  loadingMore,
  onLoadMore,
}: {
  readonly page: AiRunHistoryPage;
  readonly filters: HistoryFilters;
  readonly loadingMore: boolean;
  readonly onLoadMore: () => void;
}) {
  const filtered = page.items.filter((item) => matchesState(item, filters.state));

  if (page.items.length === 0 && hasAiRunHistoryFilter(filters.server)) {
    return (
      <AiResultMessage title="条件に合うAI結果がありません">
        <span>AI App や期間を変えるか、絞り込みを解除してください。</span>
        <button className="secondary-button" type="button" onClick={filters.clear}>絞り込みを解除</button>
      </AiResultMessage>
    );
  }

  return (
    <>
      <p id="history-filter-scope" className="ai-history-filters__scope" role="status">
        {scopeText(page, filters, filtered.length)}
      </p>

      {filtered.length === 0 && page.items.length > 0 ? (
        <AiResultMessage title="読み込み済みの履歴に該当する処理状態の結果がありません">
          処理状態の絞り込みを変更してください。
          {page.nextCursor !== null ? "続きの履歴は、下のボタンから確認できます。" : null}
        </AiResultMessage>
      ) : (
        <HistoryList items={filtered} nextCursor={null} loadingMore={loadingMore} onLoadMore={onLoadMore} />
      )}

      {page.nextCursor !== null ? (
        <button className="ai-results-more" type="button" onClick={onLoadMore} disabled={loadingMore}>
          {loadingMore ? "読み込んでいます…" : "さらに読み込む"}
        </button>
      ) : null}
    </>
  );
}
