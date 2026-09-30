import { useState } from "react";

import { AiResultMessage, featureLabel, HistoryList } from "./components";
import { AI_RUN_FEATURE_IDS, type AiRunHistoryItem, type AiRunHistoryPage } from "./model";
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

export function FilteredHistory({
  page,
  loadingMore,
  onLoadMore,
  onRefresh,
}: {
  readonly page: AiRunHistoryPage;
  readonly loadingMore: boolean;
  readonly onLoadMore: () => void;
  readonly onRefresh: () => void;
}) {
  const [feature, setFeature] = useState("all");
  const [stateFilter, setStateFilter] = useState<StateFilter>("all");
  const filtered = page.items.filter((item) =>
    (feature === "all" || item.featureId === feature) && matchesState(item, stateFilter),
  );
  const hasFilter = feature !== "all" || stateFilter !== "all";

  return (
    <>
      <fieldset className="ai-history-filters" aria-describedby="history-filter-scope">
        <legend>履歴を絞り込む</legend>
        <div className="ai-history-filters__fields">
          <label htmlFor="history-feature">
            AI App
            <select id="history-feature" value={feature} onChange={(event) => setFeature(event.target.value)}>
              <option value="all">すべての機能</option>
              {AI_RUN_FEATURE_IDS.map((id) => <option key={id} value={id}>{featureLabel(id)}</option>)}
            </select>
          </label>
          <label htmlFor="history-state">
            処理状態
            <select id="history-state" value={stateFilter} onChange={(event) => {
              const option = STATE_FILTERS.find((item) => item.value === event.target.value);
              if (option) setStateFilter(option.value);
            }}>
              {STATE_FILTERS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
        </div>
        <div className="ai-history-filters__actions">
          <button className="secondary-button" type="button" disabled={!hasFilter} onClick={() => {
            setFeature("all");
            setStateFilter("all");
          }}>絞り込みを解除</button>
          <button className="secondary-button" type="button" onClick={onRefresh} disabled={loadingMore}>
            最新の履歴を取得
          </button>
        </div>
      </fieldset>

      <p id="history-filter-scope" className="ai-history-filters__scope" role="status">
        読み込み済み {page.items.length} 件のうち {filtered.length} 件を表示。
        {page.nextCursor !== null
          ? "未読込の履歴があります。絞り込みの対象を増やすには、さらに読み込んでください。"
          : "現在取得できる履歴をすべて読み込みました。"}
      </p>

      {filtered.length === 0 && page.items.length > 0 ? (
        <AiResultMessage title="読み込み済みの履歴に該当する結果がありません">
          絞り込みを変更してください。
          {page.nextCursor !== null ? "未読込の履歴は、下のボタンから確認できます。" : null}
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
