import "../text-result/styles.css";
import "../ai-results/results.css";

import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { selectGarden } from "../garden-model";
import { AiResultMessage, RunDetailHeading, RunDetailView } from "../ai-results/components";
import { resolveRunDetailGarden } from "../ai-results/detail-garden";
import { useHistoryPath } from "../ai-results/history-garden";
import { useAiRunDetail, type AiRunPageError } from "../ai-results/hooks";
import { TERMS_CONSENT_REQUIRED_COPY } from "../consent/required-copy.js";
import { useParams } from "react-router";
import { ROLE_LABELS } from "../role-labels";
import { usePageParams } from "../platform/use-page-params.js";

export function meta() {
  return [
    { title: "AI結果の詳細 | minori" },
    { name: "description", content: "本人が実行したAI App結果の詳細" },
  ];
}

const DETAIL_ERROR_COPY = {
  unauthorized: { title: "ログインの有効期限が切れています", hint: "もう一度ログインすると確認できます。", retry: false },
  consent_required: { ...TERMS_CONSENT_REQUIRED_COPY, retry: false },
  forbidden: { title: "このAI結果を見る権限がありません", hint: "自分が実行したAI結果だけを表示できます。", retry: false },
  not_found: { title: "AI結果が見つかりません", hint: "一覧から選び直してください。", retry: false },
  unavailable: { title: "AI結果に接続できません", hint: "接続を確認して、もう一度お試しください。", retry: true },
  identity_mismatch: { title: "現在の園・アカウントとこの結果が一致しません", hint: "ログインし直してから、一覧から開いてください。", retry: false },
  identity_unavailable: { title: "ログイン中のアカウントを確認できません", hint: "接続を確認して、もう一度お試しください。", retry: true },
  invalid: { title: "AI結果を表示できません", hint: "接続を確認して、もう一度お試しください。", retry: true },
} as const satisfies Record<AiRunPageError, { readonly title: string; readonly hint: string; readonly retry: boolean }>;

function DetailErrorMessage({ reason, onRetry }: { readonly reason: AiRunPageError; readonly onRetry: () => void }) {
  const copy = DETAIL_ERROR_COPY[reason];
  return (
    <AiResultMessage title={copy.title} tone="error">
      <span>{copy.hint}</span>
      {copy.retry ? <button className="secondary-button" type="button" onClick={onRetry}>もう一度取得する</button> : null}
    </AiResultMessage>
  );
}

export default function Run() {
  const session = useSession();
  const gardens = useGardens({
    enabled: session.state.kind === "authenticated",
    identityKey: session.state.kind === "authenticated" ? session.state.session.user.id : "",
    onUnauthorized: session.refresh,
  });
  const { runId = "" } = useParams();
  const [searchParams] = usePageParams();
  const requestedOrganizationId = searchParams.get("organizationId") ?? "";
  const userId = session.state.kind === "authenticated" ? session.state.session.user.id : "";
  const detailGarden = gardens.state.kind === "ready"
    ? resolveRunDetailGarden(gardens.state.gardens, requestedOrganizationId)
    : null;
  const targetGarden = detailGarden?.kind === "member" ? detailGarden.garden : null;
  const gardenState = selectGarden(gardens.state, targetGarden?.id ?? "");
  const historyPath = useHistoryPath(gardenState);
  const detail = useAiRunDetail({
    enabled: session.state.kind === "authenticated" && targetGarden !== null,
    runId,
    organizationId: targetGarden?.id ?? "",
    userId,
    onUnauthorized: session.refresh,
    onConsentRequired: session.refresh,
  });

  if (session.state.kind !== "authenticated") {
    return <SessionEntry {...session} />;
  }

  const gardenContext = targetGarden ? (
    <section className="ai-results-detail-context" aria-label="対象の園">
      <p className="step-label">対象の園</p>
      <strong>{targetGarden.name}</strong>
      <span>{ROLE_LABELS[targetGarden.role]} · 現在の所属を確認済み</span>
    </section>
  ) : null;

  return (
    <AppFrame
      active="runs"
      user={session.state.session.user}
      gardenState={gardenState}
      onUserAction={session.recordActivity}
    >
      <div className="ai-results-page">
        {targetGarden !== null && detail.state.kind === "ready" ? null : (
          <>
            <RunDetailHeading title="AI結果の詳細" historyPath={historyPath} />
            {gardenContext}
          </>
        )}
        {gardens.state.kind === "loading" ? (
          <AiResultMessage title="園の情報を確認しています…" />
        ) : gardens.state.kind === "failed" ? (
          <AiResultMessage title="園情報を確認できません" tone="error">
            <span>接続を確認して、もう一度お試しください。</span>
            <button className="secondary-button" type="button" onClick={gardens.refresh}>園情報を再取得する</button>
          </AiResultMessage>
        ) : gardens.state.kind === "empty" ? (
          <AiResultMessage title="所属している園がありません" tone="error">現在所属している園のAI結果だけを表示できます。</AiResultMessage>
        ) : gardens.state.kind === "unconnected" ? (
          <AiResultMessage title="園情報の接続準備中です">現在はAI結果を確認できません。</AiResultMessage>
        ) : detailGarden?.kind === "unspecified" ? (
          <AiResultMessage title="どの園のAI結果か分かりません" tone="error">
            AI結果の一覧から、見たい結果を選び直してください。
          </AiResultMessage>
        ) : detailGarden?.kind === "not_member" ? (
          <AiResultMessage title="この園のAI結果は表示できません" tone="error">
            現在所属している園の結果だけを表示できます。
          </AiResultMessage>
        ) : detail.state.kind === "loading" ? (
          <AiResultMessage title="AI結果を読み込んでいます…" />
        ) : detail.state.kind === "error" ? (
          <DetailErrorMessage reason={detail.state.reason} onRetry={detail.refresh} />
        ) : (
          <RunDetailView
            run={detail.state.run}
            detail={detail.state.detail}
            observing={detail.state.activity === "observing"}
            refresh={{ onRefresh: detail.refresh, refreshing: detail.state.activity === "refreshing" }}
            context={gardenContext}
          />
        )}
      </div>
    </AppFrame>
  );
}
