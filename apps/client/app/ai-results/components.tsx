import { Link } from "react-router";
import type { ReactNode } from "react";

import { SavedImageResult } from "../image-generation/components";
import { TextResultBody } from "../text-result/components";

import { AI_APPS } from "../app-shell-model";

import type {
  AiRunHistoryItem,
  AiRunRecord,
  AiRunResult,
  AiRunStatus,
} from "./model";
import { formatAiRunUpdatedAt, isTerminalAiRunStatus } from "./model";
import { aiMailSourcePath, aiRunDetailPath } from "./paths";
import { BackLink } from "../back-link";

export const FEATURE_LABELS: Record<string, string> = Object.fromEntries(
  AI_APPS.map((app) => [app.id, app.name]),
);

const STATUS_LABELS: Record<AiRunStatus, string> = {
  queued: "受付済み",
  running: "準備中",
  streaming: "生成中",
  succeeded: "完了",
  failed: "失敗",
  cancelled: "キャンセル",
};

export function statusLabel(status: AiRunStatus): string {
  return STATUS_LABELS[status];
}

export function featureLabel(featureId: string): string {
  return FEATURE_LABELS[featureId] ?? "AI App";
}

function settlementLabel(settlementStatus: AiRunRecord["settlementStatus"]): string | null {
  return settlementStatus === "reconciliation_pending" ? "精算確認待ち" : null;
}

interface AiResultMessageAction {
  readonly label: string;
  readonly to: string;
}

export const CHOOSE_AI_APP_ACTION: AiResultMessageAction = { label: "ホームでAI Appを選ぶ", to: "/#apps-title" };

export function AiResultMessage({
  title,
  children,
  tone = "neutral",
  action,
}: {
  readonly title: string;
  readonly children?: ReactNode;
  readonly tone?: "neutral" | "error" | "success";
  readonly action?: AiResultMessageAction;
}) {
  return (
    <section className={`ai-results-message ai-results-message--${tone}`}>
      <div role={tone === "error" ? "alert" : "status"}>
        <h2>{title}</h2>
        {children ? <div className="ai-results-message__body">{children}</div> : null}
      </div>
      {action ? <Link className="primary-link ai-results-message__action" to={action.to}>{action.label}</Link> : null}
    </section>
  );
}

export function HistoryItemCard({ item }: { readonly item: AiRunHistoryItem }) {
  const stateCopy = settlementLabel(item.settlementStatus) ?? (
    item.status === "succeeded" && item.settlementStatus !== "settled"
      ? "精算待ち"
      : statusLabel(item.status)
  );
  return (
    <li className="ai-results-history__item">
      <Link
        className="ai-results-history__link"
        to={aiRunDetailPath(item.runId, item.organizationId)}
      >
        <span className="ai-results-history__icon" aria-hidden="true">▤</span>
        <span className="ai-results-history__body">
          <strong>{featureLabel(item.featureId)}</strong>
          <span>{stateCopy}</span>
        </span>
        <span className="ai-results-history__meta">
          <time dateTime={item.updatedAt}>{formatAiRunUpdatedAt(item.updatedAt)}</time>
          <span aria-hidden="true">→</span>
        </span>
      </Link>
    </li>
  );
}

export function HistoryList({
  items,
  nextCursor,
  loadingMore,
  onLoadMore,
}: {
  readonly items: readonly AiRunHistoryItem[];
  readonly nextCursor: string | null;
  readonly loadingMore: boolean;
  readonly onLoadMore: () => void;
}) {
  if (items.length === 0) {
    return <AiResultMessage title="まだAI結果がありません" action={CHOOSE_AI_APP_ACTION}>AI Appを実行すると、ここに本人の履歴だけが表示されます。</AiResultMessage>;
  }
  return (
    <>
      <ul className="ai-results-history" aria-label="AI実行履歴">
        {items.map((item) => <HistoryItemCard item={item} key={item.runId} />)}
      </ul>
      {nextCursor !== null ? (
        <button
          className="ai-results-more"
          type="button"
          onClick={onLoadMore}
          disabled={loadingMore}
        >
          {loadingMore ? "読み込んでいます…" : "さらに読み込む"}
        </button>
      ) : null}
    </>
  );
}

function visibleResult(run: AiRunRecord): AiRunResult | null {
  if (run.status !== "succeeded" || run.result === null) return null;
  if (run.result.kind === "image") return run.result;
  return run.settlementStatus === "not_started" ? null : run.result;
}

export function RunStateSummary({
  run,
  onRefresh,
}: {
  readonly run: AiRunRecord;
  readonly onRefresh?: (() => void) | undefined;
}) {
  const refresh = onRefresh ? <RefreshRunButton onRefresh={onRefresh} /> : null;
  const result = visibleResult(run);
  if (result !== null) {
    return <>
      {run.settlementStatus === "reconciliation_pending" ? (
        <AiResultMessage title="精算確認待ち">
          <span>{result.kind === "image" ? "保存済みの画像を表示しています。" : "確定した結果本文を表示しています。"}利用状況の精算を確認中です。</span>
          {refresh}
        </AiResultMessage>
      ) : null}
      {result.kind === "image" ? (
        <SavedImageResult key={result.fileId} result={result} label={`${featureLabel(run.featureId)}の生成結果`} />
      ) : (
        <section className="ai-results-content" aria-labelledby="ai-result-content-title">
          <div className="ai-results-content__heading">
            <h2 id="ai-result-content-title">結果本文</h2>
          </div>
          <TextResultBody featureId={run.featureId} content={result.content} />
        </section>
      )}
    </>;
  }
  if (run.outcome?.kind === "refused") {
    return <AiResultMessage title="この内容では生成できませんでした" tone="error">安全上の理由により生成を見送りました。入力内容を見直してください。</AiResultMessage>;
  }
  if (run.outcome?.kind === "empty") {
    return <AiResultMessage title="生成結果が空でした">保存できる結果がありませんでした。テーマや内容を具体的にして、新しい実行を始めてください。</AiResultMessage>;
  }
  if (run.settlementStatus === "reconciliation_pending") {
    return (
      <AiResultMessage title="精算確認待ち">
        <span>実行の成否が確認できていません。同じ入力を再送せず、状態を再確認してください。</span>
        {refresh}
      </AiResultMessage>
    );
  }
  if (run.status === "succeeded" && run.settlementStatus !== "settled") {
    return <AiResultMessage title="結果を精算しています…">精算が確認できるまで、結果本文は表示しません。</AiResultMessage>;
  }
  if (run.status === "succeeded" && run.result === null) {
    return <AiResultMessage title="結果の表示期限が過ぎています">精算済みですが、本文の保持期限を過ぎたため表示できません。</AiResultMessage>;
  }
  if (run.status === "failed") {
    return <AiResultMessage title="AI Appの実行に失敗しました" tone="error">入力内容や接続を確認して、必要なら新しい実行を開始してください。</AiResultMessage>;
  }
  if (run.status === "cancelled") {
    return <AiResultMessage title="この実行はキャンセルされました">結果本文は保存されていません。</AiResultMessage>;
  }
  if (run.status === "queued") {
    return <AiResultMessage title="AI Appを準備しています">実行を受け付けました。ページを開いたままにしなくても、あとで履歴から確認できます。</AiResultMessage>;
  }
  if (run.status === "running") {
    return <AiResultMessage title="AI Appを実行しています">安全に処理を進めています。結果が確定すると自動で表示します。</AiResultMessage>;
  }
  if (run.status === "streaming") {
    return <AiResultMessage title="結果を生成しています">生成途中の本文は表示せず、確定した結果だけを表示します。</AiResultMessage>;
  }
  return <AiResultMessage title="結果を確認できません">確定した結果本文が見つかりませんでした。</AiResultMessage>;
}

type RunDetailFollowUp = "none" | "refresh" | "observation_ended";

function runDetailFollowUp(run: AiRunRecord, observing: boolean): RunDetailFollowUp {
  if (observing) return "none";
  if (run.settlementStatus === "reconciliation_pending") return "refresh";
  return isTerminalAiRunStatus(run.status) ? "none" : "observation_ended";
}

function RefreshRunButton({ onRefresh }: { readonly onRefresh: () => void }) {
  return <button className="secondary-button" type="button" onClick={onRefresh}>最新の状態を取得する</button>;
}

export function RunDetailHeading({
  title,
  children,
}: {
  readonly title: string;
  readonly children?: ReactNode;
}) {
  return (
    <header className="ai-results-detail__heading">
      <BackLink destination="AI結果の一覧" />
      <h1>{title}</h1>
      {children}
    </header>
  );
}

export function RunDetailView({
  run,
  observing,
  onRefresh,
  context,
}: {
  readonly run: AiRunRecord;
  readonly observing: boolean;
  readonly onRefresh: () => void;
  readonly context: ReactNode;
}) {
  const followUp = runDetailFollowUp(run, observing);
  const detailStatus = settlementLabel(run.settlementStatus) ?? (
    run.status === "succeeded" && run.settlementStatus !== "settled"
      ? "精算待ち"
      : statusLabel(run.status)
  );
  return (
    <>
      <RunDetailHeading title={featureLabel(run.featureId)}>
        <p className="ai-results-detail__status">
          <span className={`ai-results-status-dot ai-results-status-dot--${run.status}`} aria-hidden="true" />
          {detailStatus}
          {observing ? <span className="ai-results-detail__observing">状態を確認中</span> : null}
        </p>
      </RunDetailHeading>
      {context}
      {followUp === "observation_ended" ? (
        <AiResultMessage title="自動の確認を終えました">
          <span>結果はまだ確定していません。最新の状態を取得して確認してください。</span>
          <RefreshRunButton onRefresh={onRefresh} />
        </AiResultMessage>
      ) : <RunStateSummary run={run} onRefresh={followUp === "refresh" ? onRefresh : undefined} />}
      {run.featureId === "mail" && run.status === "succeeded" && run.settlementStatus === "settled" && run.result !== null ? (
        <Link
          className="ai-results-edit-link"
          to={aiMailSourcePath(run.runId, run.organizationId)}
        >
          この結果を編集する
        </Link>
      ) : null}
    </>
  );
}
