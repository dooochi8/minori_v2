import "../text-result/styles.css";
import "../ai-results/results.css";

import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { shellGardenStatus } from "../garden-model";
import { AI_RESULTS_BACK_LABEL, AiResultMessage, RunDetailView } from "../ai-results/components";
import { resolveRunDetailGarden } from "../ai-results/detail-garden";
import { useAiRunDetail, type AiRunPageError } from "../ai-results/hooks";
import { Link, useParams, useSearchParams } from "react-router";

export function meta() {
  return [
    { title: "AI結果の詳細 | minori" },
    { name: "description", content: "本人が実行したAI App結果の詳細" },
  ];
}

const DETAIL_ERROR_COPY = {
  unauthorized: { title: "ログインの有効期限が切れています", hint: "もう一度ログインすると確認できます。" },
  forbidden: { title: "このAI結果を見る権限がありません", hint: "自分が実行したAI結果だけを表示できます。" },
  not_found: { title: "AI結果が見つかりません", hint: "一覧から選び直してください。" },
  unavailable: { title: "AI結果に接続できません", hint: "接続を確認して、もう一度お試しください。" },
  identity_mismatch: { title: "ログイン中のアカウントの結果ではありません", hint: "ログインし直してから、一覧から開いてください。" },
  identity_unavailable: { title: "ログイン中のアカウントを確認できません", hint: "接続を確認して、もう一度お試しください。" },
  invalid: { title: "AI結果を表示できません", hint: "接続を確認して、もう一度お試しください。" },
} as const satisfies Record<AiRunPageError, { readonly title: string; readonly hint: string }>;

const FINAL_DETAIL_ERRORS: ReadonlySet<AiRunPageError> = new Set(["not_found", "forbidden"]);

export default function Run() {
  const session = useSession();
  const gardens = useGardens({
    enabled: session.state.kind === "authenticated",
    identityKey: session.state.kind === "authenticated" ? session.state.session.user.id : "",
    onUnauthorized: session.refresh,
  });
  const { runId = "" } = useParams();
  const [searchParams] = useSearchParams();
  const requestedOrganizationId = searchParams.get("organizationId") ?? "";
  const userId = session.state.kind === "authenticated" ? session.state.session.user.id : "";
  const detailGarden = gardens.state.kind === "ready"
    ? resolveRunDetailGarden(gardens.state.gardens, requestedOrganizationId)
    : null;
  const targetGarden = detailGarden?.kind === "member" ? detailGarden.garden : null;
  const detail = useAiRunDetail({
    enabled: session.state.kind === "authenticated" && targetGarden !== null,
    runId,
    organizationId: targetGarden?.id ?? "",
    userId,
    onUnauthorized: session.refresh,
  });

  if (session.state.kind !== "authenticated") {
    return <SessionEntry state={session.state} refresh={session.refresh} />;
  }

  const showsRun = targetGarden !== null && detail.state.kind === "ready";

  return (
    <AppFrame
      active="runs"
      user={session.state.session.user}
      gardenStatus={shellGardenStatus(gardens.state)}
      onUserAction={session.recordActivity}
    >
      <div className="ai-results-page">
        {targetGarden ? (
          <section className="ai-results-detail-context" aria-label="対象の園">
            <p className="step-label">GARDEN CONTEXT</p>
            <strong>{targetGarden.name}</strong>
            <span>{targetGarden.role} · 現在の所属を確認済み</span>
          </section>
        ) : null}
        {showsRun ? null : (
          <header className="ai-results-detail__heading">
            <Link className="ai-results-back" to="/runs">{AI_RESULTS_BACK_LABEL}</Link>
            <p className="eyebrow">AI RUN</p>
            <h1>AI結果の詳細</h1>
          </header>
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
          <AiResultMessage title={DETAIL_ERROR_COPY[detail.state.reason].title} tone="error">
            <span>{DETAIL_ERROR_COPY[detail.state.reason].hint}</span>
            {FINAL_DETAIL_ERRORS.has(detail.state.reason) ? null : <button className="secondary-button" type="button" onClick={detail.refresh}>もう一度取得する</button>}
          </AiResultMessage>
        ) : (
          <RunDetailView run={detail.state.run} observing={detail.state.observing} />
        )}
      </div>
    </AppFrame>
  );
}
