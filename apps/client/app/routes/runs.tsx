import "../ai-results/results.css";

import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { GardenSelector } from "../garden-selector";
import type { GardenState } from "../garden-model";
import { AiResultMessage } from "../ai-results/components";
import { FilteredHistory } from "../ai-results/history-filters";
import { useAiRunHistory } from "../ai-results/hooks";

export function meta() {
  return [
    { title: "AI結果 | minori" },
    { name: "description", content: "本人が実行したAI Appの結果履歴" },
  ];
}

function shellGardenStatus(state: GardenState): "unconnected" | "empty" | "failed" | "ready" {
  if (state.kind === "loading" || state.kind === "unconnected") return "unconnected";
  if (state.kind === "empty") return "empty";
  if (state.kind === "failed") return "failed";
  return "ready";
}

function historyErrorTitle(reason: string): string {
  switch (reason) {
    case "forbidden": return "この園のAI結果を表示できません";
    case "unauthorized": return "Sessionの有効期限が切れています";
    case "unavailable": return "AI結果に接続できません";
    case "identity_mismatch": return "現在のSessionと結果の主体が一致しません";
    default: return "AI結果を取得できません";
  }
}

export default function Runs() {
  const session = useSession();
  const gardens = useGardens({
    enabled: session.state.kind === "authenticated",
    identityKey: session.state.kind === "authenticated" ? session.state.session.user.id : "",
    onUnauthorized: session.refresh,
  });
  const selectedGardenId = gardens.state.kind === "ready" ? gardens.state.selectedGardenId : "";
  const userId = session.state.kind === "authenticated" ? session.state.session.user.id : "";
  const history = useAiRunHistory({
    enabled: session.state.kind === "authenticated" && gardens.state.kind === "ready",
    organizationId: selectedGardenId,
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
        <header className="ai-results-heading">
          <div>
            <p className="eyebrow">YOUR AI RUNS</p>
            <h1>AI結果</h1>
            <p>現在所属している園で、あなたが実行した結果だけを確認できます。</p>
          </div>
        </header>

        <div className="ai-results-context">
          <GardenSelector state={gardens.state} onSelect={gardens.choose} onRetry={gardens.refresh} />
        </div>

        {gardens.state.kind === "ready" ? (
          <section className="ai-results-section" aria-labelledby="history-title">
            <div className="ai-results-section__header">
              <h2 id="history-title">最近の実行</h2>
              <span>最大20件ずつ表示</span>
            </div>
            {history.state.kind === "loading" ? (
              <AiResultMessage title="履歴を読み込んでいます…" />
            ) : history.state.kind === "error" ? (
              <AiResultMessage title={historyErrorTitle(history.state.reason)} tone="error">
                <span>{history.state.reason === "unauthorized" ? "再度ログインすると確認できます。" : "接続を確認して、もう一度お試しください。"}</span>
                <button className="secondary-button" type="button" onClick={history.refresh}>もう一度取得する</button>
              </AiResultMessage>
            ) : history.state.page.organizationId !== selectedGardenId || history.state.page.userId !== userId ? (
              <AiResultMessage title="選択した園の履歴を読み込んでいます…" />
            ) : (
              <FilteredHistory
                key={JSON.stringify([userId, selectedGardenId])}
                page={history.state.page}
                loadingMore={history.state.loadingMore}
                onLoadMore={history.loadMore}
                onRefresh={history.refresh}
              />
            )}
          </section>
        ) : null}
      </div>
    </AppFrame>
  );
}
