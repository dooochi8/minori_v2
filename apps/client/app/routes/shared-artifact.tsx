import "../text-result/styles.css";
import "../ai-results/results.css";
import "../shared-artifacts/styles.css";

import { useParams } from "react-router";

import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { managesGarden } from "../garden-model";
import { AiResultMessage } from "../ai-results/components";
import { SharedArtifactDetail, SharedArtifactHeading, sharedArtifactErrorCopy } from "../shared-artifacts/components";
import { useSharedArtifactDetail } from "../shared-artifacts/hooks";
import { ROLE_LABELS } from "../role-labels";
import type { SharedArtifactError } from "../shared-artifacts/model";
import { SupportAccessPanel } from "../support-access/panel";
import { usePageParams } from "../platform/use-page-params";

export function meta() {
  return [
    { title: "共有された成果物 | minori" },
    { name: "description", content: "園内で共有された成果物の内容" },
  ];
}

export default function SharedArtifact() {
  const session = useSession();
  const gardens = useGardens({
    enabled: session.state.kind === "authenticated",
    identityKey: session.state.kind === "authenticated" ? session.state.session.user.id : "",
    onUnauthorized: session.refresh,
  });
  const { shareId = "" } = useParams();
  const [searchParams] = usePageParams();
  const requestedOrganizationId = searchParams.get("organizationId") ?? "";
  const userId = session.state.kind === "authenticated" ? session.state.session.user.id : "";
  const targetGarden = gardens.state.kind === "ready"
    ? gardens.state.gardens.find((garden) => garden.id === requestedOrganizationId)
    : undefined;
  const detail = useSharedArtifactDetail({
    enabled: session.state.kind === "authenticated" && targetGarden !== undefined,
    shareId,
    organizationId: requestedOrganizationId,
    userId,
    onSessionRecheck: session.refresh,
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
      active="shared"
      user={session.state.session.user}
      gardenState={gardens.state}
      onUserAction={session.recordActivity}
    >
      <div className="ai-results-page">
        {targetGarden !== undefined && detail.state.kind === "ready" ? gardenContext : (
          <>
            <SharedArtifactHeading title="共有された成果物" />
            {gardenContext}
          </>
        )}
        {gardens.state.kind === "loading" ? (
          <AiResultMessage title="園とログイン状態を確認しています…" />
        ) : gardens.state.kind === "failed" ? (
          <AiResultMessage title="園情報を確認できません" tone="error">
            <span>接続を確認して、もう一度お試しください。</span>
            <button className="secondary-button" type="button" onClick={gardens.refresh}>園情報を再取得する</button>
          </AiResultMessage>
        ) : gardens.state.kind === "empty" ? (
          <AiResultMessage title="所属している園がありません" tone="error">現在所属している園の共有だけを表示できます。</AiResultMessage>
        ) : gardens.state.kind === "unconnected" ? (
          <AiResultMessage title="園情報の接続準備中です">現在は共有を確認できません。</AiResultMessage>
        ) : targetGarden === undefined ? (
          <AiResultMessage title="この共有を表示する権限がありません" tone="error">
            <span>現在所属している園の共有だけを表示できます。</span>
          </AiResultMessage>
        ) : detail.state.kind === "loading" ? (
          <AiResultMessage title="共有を読み込んでいます…" />
        ) : detail.state.kind === "revoked" ? (
          <AiResultMessage title="共有を解除しました" tone="success">
            <span>園の職員はこの共有を見られなくなりました。</span>
          </AiResultMessage>
        ) : detail.state.kind === "error" ? (
          <SharedArtifactDetailError reason={detail.state.reason} onRetry={detail.refresh} />
        ) : (
          <>
            <SharedArtifactDetail
              share={detail.state.share}
              revoking={detail.state.revoking}
              revokeError={detail.state.revokeError}
              onRevoke={detail.revoke}
            />
            {managesGarden(targetGarden) ? (
              <SupportAccessPanel
                key={detail.state.share.id}
                organizationId={targetGarden.id}
                target={{ resourceType: "shared_artifact", resourceId: detail.state.share.id }}
              />
            ) : null}
          </>
        )}
      </div>
    </AppFrame>
  );
}

const RETRYABLE_ERRORS = {
  unauthorized: true,
  unavailable: true,
  invalid: true,
  not_found: false,
  forbidden: false,
  consent_required: false,
} as const satisfies Record<SharedArtifactError, boolean>;

function SharedArtifactDetailError({ reason, onRetry }: { readonly reason: SharedArtifactError; readonly onRetry: () => void }) {
  const copy = sharedArtifactErrorCopy(reason, "detail");
  return (
    <AiResultMessage title={copy.title} tone="error">
      <span>{copy.hint}</span>
      {RETRYABLE_ERRORS[reason] ? <button className="secondary-button" type="button" onClick={onRetry}>もう一度取得する</button> : null}
    </AiResultMessage>
  );
}
