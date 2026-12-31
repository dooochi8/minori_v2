import { isTextFeatureId, runInputView, type RunInputView, type TextFeatureId } from "@minori/contracts";
import { Link } from "react-router";
import { ScreenLink } from "../screen-transition";
import type { ReactNode } from "react";

import { SavedImageResult } from "../image-generation/components";
import { TextResultBody, TextResultSections } from "../text-result/components";

import type {
  AiRunDetail,
  AiRunHistoryItem,
  AiRunRecord,
} from "./model";
import { aiRunPhase, formatAiRunDetailUpdatedAt, formatAiRunUpdatedAt, isRateableRun } from "./model";
import { aiComposeRunPath, aiMailSourcePath, aiRunDetailPath } from "./paths";
import { BackLink } from "../back-link";
import { JellyArrival } from "../jelly-arrival";
import { LineIcon, featureIconName } from "../line-icon";
import { RunFeedback } from "./feedback-panel";
import { SupportAccessPanel } from "../support-access/panel";
import { ArrivingItem, ArrivingList } from "../arriving-rows";
import { featureLabel, runStateChip, type RunStateTone } from "./labels";

interface AiResultMessageLinkAction {
  readonly label: string;
  readonly to: string;
}

export interface AiRunRefreshAction {
  readonly onRefresh: () => void;
  readonly refreshing: boolean;
}

export const CHOOSE_AI_APP_ACTION: AiResultMessageLinkAction = { label: "ホームでAI Appを選ぶ", to: "/#apps-title" };

function RefreshRunButton({ action }: { readonly action: AiRunRefreshAction }) {
  return (
    <button
      className="secondary-button ai-results-message__action"
      type="button"
      onClick={action.onRefresh}
      disabled={action.refreshing}
    >
      {action.refreshing ? "取得しています…" : "最新の状態を取得する"}
    </button>
  );
}

export type AiResultMessageTone = "neutral" | "empty" | "loading" | "error" | "success";

const MESSAGE_ICONS: Readonly<Record<AiResultMessageTone, ReactNode>> = {
  neutral: null,
  loading: null,
  empty: <JellyArrival icon="empty" size="2rem" />,
  error: <LineIcon name="alert" />,
  success: <LineIcon name="check" />,
};

const LOADING_ROWS = ["first", "second", "third"] as const;

function LoadingRows() {
  return (
    <span className="ai-results-message__skeleton" aria-hidden="true">
      {LOADING_ROWS.map((row) => (
        <span className="ai-results-message__skeleton-row" key={row}>
          <span className="skeleton ai-results-message__skeleton-icon" />
          <span className="skeleton ai-results-message__skeleton-line" />
          <span className="skeleton ai-results-message__skeleton-line ai-results-message__skeleton-line--short" />
        </span>
      ))}
    </span>
  );
}

export function AiResultMessage({
  title,
  children,
  tone = "neutral",
  action,
  refresh,
}: {
  readonly title: string;
  readonly children?: ReactNode;
  readonly tone?: AiResultMessageTone;
  readonly action?: AiResultMessageLinkAction;
  readonly refresh?: AiRunRefreshAction | undefined;
}) {
  const icon = MESSAGE_ICONS[tone];
  return (
    <section className="state-panel ai-results-message" data-tone={tone}>
      {icon === null ? null : <span className="ai-results-message__icon" aria-hidden="true">{icon}</span>}
      <div role={tone === "error" ? "alert" : "status"}>
        <h2>{title}</h2>
        {children ? <div className="ai-results-message__body">{children}</div> : null}
      </div>
      {tone === "loading" ? <LoadingRows /> : null}
      {action ? <Link className="primary-link ai-results-message__action" to={action.to}>{action.label}</Link> : null}
      {refresh ? <RefreshRunButton action={refresh} /> : null}
    </section>
  );
}

export type RunStatusTone = RunStateTone | "busy";

type RunStatusSubject = Pick<AiRunRecord, "status" | "settlementStatus">;

export function runStatusTone(run: RunStatusSubject): RunStatusTone {
  return aiRunPhase(run) === "active" ? "busy" : runStateChip(run).tone;
}

export function RunStatusChip({ run }: { readonly run: RunStatusSubject }) {
  return <span className="chip ai-results-status" data-tone={runStatusTone(run)}>{runStateChip(run).label}</span>;
}

export function HistoryItemCard({
  item,
  actions,
}: {
  readonly item: AiRunHistoryItem;
  readonly actions?: ReactNode;
}) {
  return (
    <ArrivingItem
      itemKey={item.runId}
      className={item.pinned ? "ai-results-history__item ai-results-history__item--pinned" : "ai-results-history__item"}
    >
      <ScreenLink
        className="ai-results-history__link"
        transition="forward"
        to={aiRunDetailPath(item.runId, item.organizationId)}
      >
        <span className="ai-results-history__icon" data-ai-app={item.featureId}><LineIcon name={featureIconName(item.featureId)} /></span>
        <span className="ai-results-history__body">
          <strong>{item.title ?? featureLabel(item.featureId)}</strong>
          {item.summary === null ? null : <span className="ai-results-history__summary">{item.summary}</span>}
          <span className="ai-results-history__state">
            {item.pinned ? <span className="chip ai-results-history__badge">ピン留め</span> : null}
            {item.title === null ? null : <>{featureLabel(item.featureId)}<span className="sr-only">・</span></>}
            <RunStatusChip run={item} />
          </span>
        </span>
        <span className="ai-results-history__meta">
          <time dateTime={item.updatedAt}>{formatAiRunUpdatedAt(item.updatedAt)}</time>
          <span aria-hidden="true">→</span>
        </span>
      </ScreenLink>
      {actions}
    </ArrivingItem>
  );
}

export function HistoryList({
  items,
  nextCursor,
  loadingMore,
  onLoadMore,
  renderActions,
  loadedKeys,
  swapped = false,
}: {
  readonly items: readonly AiRunHistoryItem[];
  readonly nextCursor: string | null;
  readonly loadingMore: boolean;
  readonly onLoadMore: () => void;
  readonly renderActions?: (item: AiRunHistoryItem) => ReactNode;
  readonly loadedKeys?: readonly string[];
  readonly swapped?: boolean;
}) {
  if (items.length === 0) {
    return <AiResultMessage title="まだAI結果がありません" tone="empty" action={CHOOSE_AI_APP_ACTION}>AI Appを実行すると、ここに本人の履歴だけが表示されます。</AiResultMessage>;
  }
  return (
    <>
      <ArrivingList
        loadedKeys={loadedKeys ?? items.map((item) => item.runId)}
        className={swapped ? "ai-results-history ai-results-history--swapped" : "ai-results-history"}
        label="AI実行履歴"
      >
        {items.map((item) => <HistoryItemCard item={item} key={item.runId} actions={renderActions?.(item)} />)}
      </ArrivingList>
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

export function RunStateSummary({
  run,
  refresh,
  imageHeading,
}: {
  readonly run: AiRunRecord;
  readonly refresh?: AiRunRefreshAction | undefined;
  readonly imageHeading?: ReactNode;
}) {
  const pending = run.settlementStatus === "reconciliation_pending";
  if (run.status === "succeeded" && run.result !== null) {
    const result = run.result;
    const settlementNotice = pending ? (
      <AiResultMessage title="精算確認待ち" refresh={refresh}>
        {result.kind === "image" ? "保存済みの画像を表示しています。" : "確定した結果本文を表示しています。"}利用状況の精算を確認中です。
      </AiResultMessage>
    ) : null;
    if (result.kind === "image") {
      return <>
        {imageHeading === undefined ? null : <h2 className="image-generation-heading">{imageHeading}</h2>}
        <SavedImageResult key={result.fileId} result={result} label={`${featureLabel(run.featureId)}の生成結果`} />
        {settlementNotice}
      </>;
    }
    return <>
      {settlementNotice}
      <section className="ai-results-content" aria-labelledby="ai-result-content-title">
        <div className="ai-results-content__heading">
          <h2 id="ai-result-content-title">結果本文</h2>
        </div>
        <TextResultBody featureId={run.featureId} content={result.content} />
      </section>
    </>;
  }
  if (run.outcome?.kind === "refused") {
    return <AiResultMessage title="この内容では生成できませんでした" tone="error">安全上の理由により生成を見送りました。入力内容を見直してください。</AiResultMessage>;
  }
  if (run.outcome?.kind === "empty") {
    return <AiResultMessage title="生成結果が空でした">保存できる結果がありませんでした。テーマや内容を具体的にして、新しい実行を始めてください。</AiResultMessage>;
  }
  if (run.status === "succeeded" && run.settlementStatus === "not_started") {
    return <AiResultMessage title="結果を精算しています…">精算が確認できるまで、結果本文は表示しません。</AiResultMessage>;
  }
  if (run.status === "succeeded") {
    return <AiResultMessage title="結果の表示期限が過ぎています" refresh={pending ? refresh : undefined}>本文の保持期限を過ぎたため表示できません。</AiResultMessage>;
  }
  if (pending) {
    return <AiResultMessage title="精算確認待ち" refresh={refresh}>実行の成否が確認できていません。同じ入力を再送せず、状態を再確認してください。</AiResultMessage>;
  }
  if (run.status === "failed") {
    return <AiResultMessage title="AI Appの実行に失敗しました" tone="error">入力内容や接続を確認して、必要なら新しい実行を開始してください。</AiResultMessage>;
  }
  if (run.status === "cancelled") {
    return <AiResultMessage title="この実行はキャンセルされました">結果本文は保存されていません。</AiResultMessage>;
  }
  if (refresh) {
    return <AiResultMessage title="自動の確認を終えました" refresh={refresh}>結果はまだ確定していません。最新の状態を取得して確認してください。</AiResultMessage>;
  }
  if (run.status === "queued") {
    return <AiResultMessage title="AI Appを準備しています">実行を受け付けました。ページを開いたままにしなくても、あとで履歴から確認できます。</AiResultMessage>;
  }
  if (run.status === "running") {
    return <AiResultMessage title="AI Appを実行しています">安全に処理を進めています。結果が確定すると自動で表示します。</AiResultMessage>;
  }
  return <AiResultMessage title="結果を生成しています">生成途中の本文は表示せず、確定した結果だけを表示します。</AiResultMessage>;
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

interface RunFollowUp {
  readonly label: string;
  readonly to: (runId: string, organizationId: string) => string;
}

function composeRunPath(featureId: TextFeatureId): RunFollowUp["to"] {
  return (runId, organizationId) => aiComposeRunPath(featureId, runId, organizationId);
}

const DRAFT_AND_SHARE_LABEL = "下書きの編集・共有へ進む";
const EDIT_RESULT_LABEL = "この結果を編集する";

const RUN_FOLLOW_UPS: Readonly<Record<TextFeatureId, RunFollowUp>> = {
  mail: { label: EDIT_RESULT_LABEL, to: aiMailSourcePath },
  seisaku: { label: DRAFT_AND_SHARE_LABEL, to: composeRunPath("seisaku") },
  youroku: { label: DRAFT_AND_SHARE_LABEL, to: composeRunPath("youroku") },
  kotoba: { label: DRAFT_AND_SHARE_LABEL, to: composeRunPath("kotoba") },
  otayori: { label: DRAFT_AND_SHARE_LABEL, to: composeRunPath("otayori") },
  denwa: { label: DRAFT_AND_SHARE_LABEL, to: composeRunPath("denwa") },
  hiyari: { label: DRAFT_AND_SHARE_LABEL, to: composeRunPath("hiyari") },
  asobi: { label: DRAFT_AND_SHARE_LABEL, to: composeRunPath("asobi") },
  geki: { label: EDIT_RESULT_LABEL, to: composeRunPath("geki") },
};

const RUN_INPUT_NOTICES: Readonly<Record<Exclude<RunInputView["kind"], "sections">, string>> = {
  missing: "入力内容は残っていません。保持期限を過ぎると表示できなくなります。",
  unsupported: "このアプリの入力内容の表示には対応していません。",
  unreadable: "この入力内容は表示できない形式です。",
};

function runFollowUp(run: AiRunRecord): RunFollowUp | null {
  if (run.status !== "succeeded" || run.settlementStatus !== "settled" || run.result === null) return null;
  return isTextFeatureId(run.featureId) ? RUN_FOLLOW_UPS[run.featureId] : null;
}

function feedbackTarget(run: AiRunRecord): { readonly textContent: string | null } | null {
  if (!isRateableRun(run) || run.result === null) return null;
  return { textContent: run.result.kind === "image" || !isTextFeatureId(run.featureId) ? null : run.result.content };
}

function RunInput({ featureId, input }: { readonly featureId: string; readonly input: AiRunDetail["input"] }) {
  const view = runInputView(featureId, input);
  return (
    <section className="ai-results-content" aria-labelledby="ai-result-input-title">
      <div className="ai-results-content__heading">
        <h2 id="ai-result-input-title">入力内容</h2>
      </div>
      {view.kind === "sections" ? (
        <TextResultSections sections={view.sections} />
      ) : (
        <p className="text-result text-result--unreadable">{RUN_INPUT_NOTICES[view.kind]}</p>
      )}
    </section>
  );
}

export function RunDetailView({
  run,
  detail,
  observing,
  refresh,
  context,
}: {
  readonly run: AiRunRecord;
  readonly detail: AiRunDetail;
  readonly observing: boolean;
  readonly refresh: AiRunRefreshAction;
  readonly context: ReactNode;
}) {
  const followUp = runFollowUp(run);
  const feedback = feedbackTarget(run);
  return (
    <>
      <RunDetailHeading title={featureLabel(run.featureId)}>
        <p className="ai-results-detail__status">
          <RunStatusChip run={run} />
          {observing ? <span className="ai-results-detail__observing">状態を確認中</span> : null}
        </p>
        <p className="ai-results-detail__updated">
          更新日時
          <time dateTime={detail.updatedAt}>{formatAiRunDetailUpdatedAt(detail.updatedAt)}</time>
        </p>
      </RunDetailHeading>
      {context}
      <RunStateSummary run={run} refresh={observing ? undefined : refresh} />
      {followUp === null ? null : (
        <Link className="ai-results-edit-link" to={followUp.to(run.runId, run.organizationId)}>
          {followUp.label}
        </Link>
      )}
      {feedback === null ? null : (
        <RunFeedback key={run.runId} runId={run.runId} featureId={run.featureId} textContent={feedback.textContent} />
      )}
      <RunInput featureId={run.featureId} input={detail.input} />
      {run.status === "succeeded" && run.result !== null ? (
        <SupportAccessPanel
          key={`support:${run.runId}`}
          organizationId={run.organizationId}
          target={{ resourceType: "ai_run", resourceId: run.runId }}
        />
      ) : null}
    </>
  );
}
