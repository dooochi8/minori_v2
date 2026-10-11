import "../ai-results/results.css";

import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import type { GardenState } from "../garden-model";
import { AiResultMessage, RunDetailView } from "../ai-results/components";
import { useAiRunDetail } from "../ai-results/hooks";
import { useParams, useSearchParams } from "react-router";

export function meta() {
  return [
    { title: "AI結果の詳細 | minori" },
    { name: "description", content: "本人が実行したAI App結果の詳細" },
  ];
}

function shellGardenStatus(state: GardenState): "unconnected" | "empty" | "failed" | "ready" {
  if (state.kind === "loading" || state.kind === "unconnected") return "unconnected";
  if (state.kind === "empty") return "empty";
  if (state.kind === "failed") return "failed";
  return "ready";
}

function detailErrorTitle(reason: string): string {
  switch (reason) {
    case "unauthorized": return "Sessionの有効期限が切れています";
    case "forbidden": return "このAI結果を表示する権限がありません";
    case "not_found": return "AI結果が見つかりません";
    case "unavailable": return "AI結果に接続できません";
    case "identity_mismatch": return "現在のSessionと結果の主体が一致しません";
    default: return "AI結果を表示できません";
  }
}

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
  const organizationIsMember = gardens.state.kind === "ready" && gardens.state.gardens.some(
    (garden) => garden.id === requestedOrganizationId,
  );
  const targetGarden = gardens.state.kind === "ready"
    ? gardens.state.gardens.find((garden) => garden.id === requestedOrganizationId)
    : undefined;
  const detail = useAiRunDetail({
    enabled: session.state.kind === "authenticated" && organizationIsMember,
    runId,
    organizationId: requestedOrganizationId,
    userId,
    onUnauthorized: session.refresh,
  });

  if (session.state.kind !== "authenticated") {
    return <SessionEntry state={session.state} refresh={session.refresh} />;
  }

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
        {gardens.state.kind === "loading" ? (
          <AiResultMessage title="園のSessionを確認しています…" />
        ) : gardens.state.kind === "failed" ? (
          <AiResultMessage title="園情報を確認できません" tone="error">
            <span>接続を確認して、もう一度お試しください。</span>
            <button className="secondary-button" type="button" onClick={gardens.refresh}>園情報を再取得する</button>
          </AiResultMessage>
        ) : gardens.state.kind === "empty" ? (
          <AiResultMessage title="所属している園がありません" tone="error">現在所属している園のAI結果だけを表示できます。</AiResultMessage>
        ) : gardens.state.kind === "unconnected" ? (
          <AiResultMessage title="園情報の接続準備中です">現在はAI結果を確認できません。</AiResultMessage>
        ) : !requestedOrganizationId ? (
          <AiResultMessage title="表示する園を確認できません" tone="error">
            履歴画面からAI結果を選択してください。
          </AiResultMessage>
        ) : !organizationIsMember ? (
          <AiResultMessage title="この園のAI結果を表示できません" tone="error">
            現在所属している園の結果だけを表示できます。
          </AiResultMessage>
        ) : detail.state.kind === "loading" ? (
          <AiResultMessage title="AI結果を読み込んでいます…" />
        ) : detail.state.kind === "error" ? (
          <AiResultMessage title={detailErrorTitle(detail.state.reason)} tone="error">
            <span>{detail.state.reason === "not_found" ? "履歴から選び直してください。" : "接続を確認して、もう一度お試しください。"}</span>
            {detail.state.reason !== "not_found" ? <button className="secondary-button" type="button" onClick={detail.refresh}>もう一度取得する</button> : null}
          </AiResultMessage>
        ) : (
          <RunDetailView run={detail.state.run} observing={detail.state.observing} />
        )}
      </div>
    </AppFrame>
  );
}
