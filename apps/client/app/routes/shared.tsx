import "../ai-results/results.css";
import "../shared-artifacts/styles.css";

import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { GardenSelector } from "../garden-selector";
import { shellGardenStatus } from "../garden-model";
import { AiResultMessage } from "../ai-results/components";
import { SharedArtifactList, sharedArtifactErrorHint, sharedArtifactErrorTitle } from "../shared-artifacts/components";
import { useSharedArtifactList } from "../shared-artifacts/hooks";

export function meta() {
  return [
    { title: "園の共有 | minori" },
    { name: "description", content: "園内で共有された成果物の一覧" },
  ];
}

export default function Shared() {
  const session = useSession();
  const gardens = useGardens({
    enabled: session.state.kind === "authenticated",
    identityKey: session.state.kind === "authenticated" ? session.state.session.user.id : "",
    onUnauthorized: session.refresh,
  });
  const selectedGardenId = gardens.state.kind === "ready" ? gardens.state.selectedGardenId : "";
  const userId = session.state.kind === "authenticated" ? session.state.session.user.id : "";
  const list = useSharedArtifactList({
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
      active="shared"
      user={session.state.session.user}
      gardenStatus={shellGardenStatus(gardens.state)}
      onUserAction={session.recordActivity}
    >
      <div className="ai-results-page">
        <header className="ai-results-heading">
          <div>
            <p className="eyebrow">SHARED IN GARDEN</p>
            <h1>園の共有</h1>
            <p>表示中の園で共有された成果物を、新しい順に確認できます。owner・admin限定の共有は、owner・adminと作成者本人だけに表示されます。</p>
          </div>
        </header>

        <div className="ai-results-context">
          <GardenSelector state={gardens.state} onSelect={gardens.choose} onRetry={gardens.refresh} />
        </div>

        {gardens.state.kind === "ready" ? (
          <section className="ai-results-section" aria-labelledby="shared-title">
            <div className="ai-results-section__header">
              <h2 id="shared-title">共有された成果物</h2>
              <span>最大20件ずつ表示</span>
            </div>
            {list.state.kind === "loading" ? (
              <AiResultMessage title="共有を読み込んでいます…" />
            ) : list.state.kind === "error" ? (
              <AiResultMessage title={sharedArtifactErrorTitle(list.state.reason, "list")} tone="error">
                <span>{sharedArtifactErrorHint(list.state.reason, "list")}</span>
                <button className="secondary-button" type="button" onClick={list.refresh}>もう一度取得する</button>
              </AiResultMessage>
            ) : list.state.page.organizationId !== selectedGardenId || list.state.page.userId !== userId ? (
              <AiResultMessage title="選択した園の共有を読み込んでいます…" />
            ) : (
              <SharedArtifactList
                items={list.state.page.items}
                nextCursor={list.state.page.nextCursor}
                loadingMore={list.state.loadingMore}
                loadMoreError={list.state.loadMoreError}
                onLoadMore={list.loadMore}
              />
            )}
          </section>
        ) : null}
      </div>
    </AppFrame>
  );
}
