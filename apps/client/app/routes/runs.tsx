import "../ai-results/results.css";

import { useState } from "react";

import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { selectedGarden } from "../garden-model";
import { GardenSelector } from "../garden-selector";
import { AiResultMessage } from "../ai-results/components";
import { FeatureCarousel } from "../ai-results/feature-carousel";
import { FilteredHistory, HistoryFilterControls, useHistoryFilters } from "../ai-results/history-filters";
import { useHistoryGarden } from "../ai-results/history-garden";
import { useAiRunHistory } from "../ai-results/hooks";
import { historyErrorTitle } from "../ai-results/labels";
import { TERMS_CONSENT_REQUIRED_COPY } from "../consent/required-copy.js";
import { isAiRunHistoryPeriodValid } from "../ai-results/model";
import { ExportPanel } from "../exports/export-panel";

export function meta() {
  return [
    { title: "AI結果 | minori" },
    { name: "description", content: "本人が実行したAI Appの結果履歴" },
  ];
}

export default function Runs() {
  const session = useSession();
  const gardens = useGardens({
    enabled: session.state.kind === "authenticated",
    identityKey: session.state.kind === "authenticated" ? session.state.session.user.id : "",
    onUnauthorized: session.refresh,
  });
  const { gardenState, notMember, chooseGarden } = useHistoryGarden(gardens);
  const garden = selectedGarden(gardenState);
  const userId = session.state.kind === "authenticated" ? session.state.session.user.id : "";
  if (session.state.kind !== "authenticated") {
    return <SessionEntry {...session} />;
  }

  return (
    <AppFrame
      active="runs"
      user={session.state.session.user}
      gardenState={gardenState}
      onUserAction={session.recordActivity}
    >
      <div className="ai-results-page">
        <header className="ai-results-heading">
          <div>
            <h1>AI結果</h1>
            <p>現在所属している園で、あなたが実行した結果だけを確認できます。</p>
          </div>
        </header>

        <div className="ai-results-context">
          <GardenSelector state={gardenState} onSelect={chooseGarden} onRetry={gardens.refresh} />
          {notMember && garden !== undefined ? (
            <AiResultMessage title="開こうとした園のAI結果は表示できません">
              現在所属している園の結果だけを表示できます。下に出しているのは「{garden.name}」の結果です。
            </AiResultMessage>
          ) : null}
        </div>

        {garden !== undefined ? (
          <>
            <RunsHistory
              key={JSON.stringify([userId, garden.id])}
              organizationId={garden.id}
              userId={userId}
              onUnauthorized={session.refresh}
            />
            <ExportPanel
              key={JSON.stringify(["export", userId, garden.id])}
              organizationId={garden.id}
              scope="own_history"
              title="自分の履歴を書き出す"
              description="この園であなたが実行したAIの結果、下書き、自分が共有した内容をファイルに保存します。保持期限が切れたものは含まれません。"
              onSessionRecheck={session.refresh}
            />
          </>
        ) : null}
      </div>
    </AppFrame>
  );
}

function useRefiltered(filterKey: string): boolean {
  const [firstKey] = useState(filterKey);
  const [refiltered, setRefiltered] = useState(false);
  if (!refiltered && filterKey !== firstKey) setRefiltered(true);
  return refiltered;
}

function RunsHistory({
  organizationId,
  userId,
  onUnauthorized,
}: {
  readonly organizationId: string;
  readonly userId: string;
  readonly onUnauthorized: () => void;
}) {
  const filters = useHistoryFilters();
  const refiltered = useRefiltered(JSON.stringify(filters.server));
  const periodValid = isAiRunHistoryPeriodValid(filters.server);
  const history = useAiRunHistory({
    enabled: periodValid,
    organizationId,
    userId,
    filter: filters.server,
    onUnauthorized,
    onConsentRequired: onUnauthorized,
  });

  return (
    <section className="ai-results-section" aria-labelledby="history-title">
      <div className="ai-results-section__header">
        <h2 id="history-title">最近の実行</h2>
        <span>最大20件ずつ表示</span>
      </div>
      <FeatureCarousel selected={filters.server.feature} onSelect={filters.setFeature} />
      <HistoryFilterControls
        filters={filters}
        refreshing={history.state.kind === "ready" && history.state.loadingMore}
        onRefresh={history.refresh}
      />
      {!periodValid ? (
        <AiResultMessage title="期間を確認してください" tone="error">
          2000年1月1日以降の実在する日付を選び、開始日は終了日と同じ日か、それより前にしてください。
        </AiResultMessage>
      ) : history.state.kind === "loading" ? (
        <AiResultMessage title="履歴を読み込んでいます…" tone="loading" />
      ) : history.state.kind === "error" ? (
        <AiResultMessage title={historyErrorTitle(history.state.reason)} tone="error">
          <span>{history.state.reason === "unauthorized" ? "再度ログインすると確認できます。"
            : history.state.reason === "consent_required" ? TERMS_CONSENT_REQUIRED_COPY.hint
            : "接続を確認して、もう一度お試しください。"}</span>
          <button className="secondary-button" type="button" onClick={history.refresh}>もう一度取得する</button>
        </AiResultMessage>
      ) : history.state.page.organizationId !== organizationId || history.state.page.userId !== userId ? (
        <AiResultMessage title="選択した園の履歴を読み込んでいます…" tone="loading" />
      ) : (
        <FilteredHistory
          page={history.state.page}
          filters={filters}
          loadingMore={history.state.loadingMore}
          onLoadMore={history.loadMore}
          onChangeEntry={history.updateEntry}
          swapped={refiltered}
        />
      )}
    </section>
  );
}
