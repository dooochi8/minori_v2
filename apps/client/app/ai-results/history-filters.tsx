import { useState } from "react";

import { AiResultMessage, CHOOSE_AI_APP_ACTION, featureLabel, HistoryList } from "./components";
import { changeNotice } from "./history-entry";
import { HistoryEntryActions, type ChangeHistoryEntry } from "./history-entry-actions";
import {
  AI_RUN_HISTORY_EARLIEST_DATE,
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
  readonly refetched: boolean;
}

const NO_FILTERS: HistoryFilterValues = { server: NO_AI_RUN_HISTORY_FILTER, state: "all", refetched: false };

function sameServerFilter(left: AiRunHistoryFilter, right: AiRunHistoryFilter): boolean {
  return left.feature === right.feature && left.from === right.from && left.to === right.to && left.archived === right.archived;
}

function withServer(current: HistoryFilterValues, server: AiRunHistoryFilter, state: StateFilter): HistoryFilterValues {
  return { server, state, refetched: current.refetched || !sameServerFilter(current.server, server) };
}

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

function dateFromInput(value: string): string | null {
  return value === "" ? null : value;
}

export interface HistoryFilters {
  readonly server: AiRunHistoryFilter;
  readonly state: StateFilter;
  readonly active: boolean;
  readonly refetched: boolean;
  readonly setFeature: (feature: AiRunFeatureId | null) => void;
  readonly setFrom: (value: string) => void;
  readonly setTo: (value: string) => void;
  readonly setArchived: (value: string) => void;
  readonly setState: (value: string) => void;
  readonly clear: () => void;
}

export function useHistoryFilters(): HistoryFilters {
  const [values, setValues] = useState<HistoryFilterValues>(NO_FILTERS);
  const setServer = (change: Partial<AiRunHistoryFilter>) =>
    setValues((current) => withServer(current, { ...current.server, ...change }, current.state));
  return {
    server: values.server,
    state: values.state,
    active: hasAiRunHistoryFilter(values.server) || values.server.archived || values.state !== "all",
    refetched: values.refetched,
    setFeature: (feature) => setServer({ feature }),
    setFrom: (value) => setServer({ from: dateFromInput(value) }),
    setTo: (value) => setServer({ to: dateFromInput(value) }),
    setArchived: (value) => setServer({ archived: value === "archived" }),
    setState: (value) => {
      const option = STATE_FILTERS.find((item) => item.value === value);
      if (option) setValues((current) => ({ ...current, state: option.value }));
    },
    clear: () => setValues((current) => withServer(current, NO_FILTERS.server, NO_FILTERS.state)),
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
    <fieldset className="ai-history-filters">
      <legend>履歴を絞り込む</legend>
      <div className="ai-history-filters__fields">
        <label htmlFor="history-view">
          表示する履歴
          <select id="history-view" value={filters.server.archived ? "archived" : "active"} onChange={(event) => filters.setArchived(event.target.value)}>
            <option value="active">通常の履歴</option>
            <option value="archived">アーカイブ</option>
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
            min={AI_RUN_HISTORY_EARLIEST_DATE}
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
            min={filters.server.from ?? AI_RUN_HISTORY_EARLIEST_DATE}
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
  const view = filters.server.archived ? "アーカイブした結果だけを、" : "";
  const order = "ピン留めした結果を先頭にして新しい順に表示しています。";
  const server = hasAiRunHistoryFilter(filters.server)
    ? `${view}AI App・期間の条件に合う結果を、${order}`
    : `${view}${order}`;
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
  onChangeEntry,
}: {
  readonly page: AiRunHistoryPage;
  readonly filters: HistoryFilters;
  readonly loadingMore: boolean;
  readonly onLoadMore: () => void;
  readonly onChangeEntry: ChangeHistoryEntry;
}) {
  const [notice, setNotice] = useState("");
  const filtered = page.items.filter((item) => matchesState(item, filters.state));
  const changeEntry: ChangeHistoryEntry = async (item, change) => {
    const result = await onChangeEntry(item, change);
    setNotice(result.kind === "ready" ? changeNotice(result.item.title ?? featureLabel(result.item.featureId), change) : "");
    return result;
  };
  const exhausted = page.items.length === 0 && page.nextCursor === null;
  const noticeRegion = <p className="ai-history-entry__notice" role="status">{notice}</p>;

  if (exhausted && filters.server.archived && !hasAiRunHistoryFilter(filters.server)) {
    return (
      <>
        {noticeRegion}
        <AiResultMessage title="アーカイブした結果はありません" tone="empty">
          <span>通常の履歴で「アーカイブ」を押すと、ここへ移ります。</span>
          <button className="secondary-button" type="button" onClick={() => filters.setArchived("active")}>通常の履歴を表示</button>
        </AiResultMessage>
      </>
    );
  }

  if (exhausted && hasAiRunHistoryFilter(filters.server)) {
    return (
      <>
        {noticeRegion}
        <AiResultMessage title="条件に合うAI結果がありません" tone="empty">
          <span>AI App や期間を変えるか、絞り込みを解除してください。</span>
          <button className="secondary-button" type="button" onClick={filters.clear}>絞り込みを解除</button>
        </AiResultMessage>
      </>
    );
  }

  return (
    <>
      <p className="ai-history-filters__scope" role="status">
        {scopeText(page, filters, filtered.length)}
      </p>
      {noticeRegion}

      {page.items.length === 0 && page.nextCursor !== null ? (
        <AiResultMessage title="読み込み済みの結果は、すべて別の一覧へ移しました">
          続きの履歴は、下のボタンから確認できます。
        </AiResultMessage>
      ) : exhausted ? (
        <AiResultMessage title="表示中のAI結果はありません" tone="empty" action={CHOOSE_AI_APP_ACTION}>
          AI Appを実行すると、ここに本人の履歴だけが表示されます。アーカイブした結果は、下のボタンから確認できます。
        </AiResultMessage>
      ) : filtered.length === 0 && page.items.length > 0 ? (
        <AiResultMessage title="読み込み済みの履歴に該当する処理状態の結果がありません" tone="empty">
          処理状態の絞り込みを変更してください。
          {page.nextCursor !== null ? "続きの履歴は、下のボタンから確認できます。" : null}
        </AiResultMessage>
      ) : (
        <HistoryList
          swapped={filters.refetched}
          items={filtered}
          nextCursor={null}
          loadingMore={loadingMore}
          onLoadMore={onLoadMore}
          renderActions={(item) => <HistoryEntryActions item={item} onChange={changeEntry} />}
        />
      )}

      {exhausted ? (
        <button className="secondary-button ai-history-filters__archive" type="button" onClick={() => filters.setArchived("archived")}>
          アーカイブした結果を表示
        </button>
      ) : null}

      {page.nextCursor !== null ? (
        <button className="ai-results-more" type="button" onClick={onLoadMore} disabled={loadingMore}>
          {loadingMore ? "読み込んでいます…" : "さらに読み込む"}
        </button>
      ) : null}
    </>
  );
}
