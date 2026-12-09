import "../text-result/styles.css";
import "../ai-results/results.css";
import "../shared-artifacts/styles.css";

import { useParams, useSearchParams } from "react-router";

import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { shellGardenStatus } from "../garden-model";
import { AiResultMessage, type AiResultMessageAction } from "../ai-results/components";
import { SharedArtifactDetail, sharedArtifactErrorCopy } from "../shared-artifacts/components";
import { useSharedArtifactDetail } from "../shared-artifacts/hooks";
import { ROLE_LABELS } from "../role-labels";
import type { SharedArtifactError } from "../shared-artifacts/model";

const BACK_TO_SHARED_ACTION: AiResultMessageAction = { label: "園の共有へ戻る", to: "/shared" };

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
  const [searchParams] = useSearchParams();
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
        {targetGarden ? (
          <section className="ai-results-detail-context" aria-label="対象の園">
            <p className="step-label">対象の園</p>
            <strong>{targetGarden.name}</strong>
            <span>{ROLE_LABELS[targetGarden.role]} · 現在の所属を確認済み</span>
          </section>
        ) : null}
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
          <AiResultMessage title="この共有を表示する権限がありません" tone="error" action={BACK_TO_SHARED_ACTION}>
            <span>現在所属している園の共有だけを表示できます。</span>
          </AiResultMessage>
        ) : detail.state.kind === "loading" ? (
          <AiResultMessage title="共有を読み込んでいます…" />
        ) : detail.state.kind === "revoked" ? (
          <AiResultMessage title="共有を解除しました" tone="success" action={BACK_TO_SHARED_ACTION}>
            <span>園の職員はこの共有を見られなくなりました。</span>
          </AiResultMessage>
        ) : detail.state.kind === "error" ? (
          <SharedArtifactDetailError reason={detail.state.reason} onRetry={detail.refresh} />
        ) : (
          <SharedArtifactDetail
            share={detail.state.share}
            revoking={detail.state.revoking}
            revokeError={detail.state.revokeError}
            onRevoke={detail.revoke}
          />
        )}
      </div>
    </AppFrame>
  );
}

function SharedArtifactDetailError({ reason, onRetry }: { readonly reason: SharedArtifactError; readonly onRetry: () => void }) {
  const copy = sharedArtifactErrorCopy(reason, "detail");
  const unreachable = reason === "not_found" || reason === "forbidden";
  return (
    <AiResultMessage title={copy.title} tone="error" {...(unreachable ? { action: BACK_TO_SHARED_ACTION } : {})}>
      <span>{copy.hint}</span>
      {unreachable ? null : <button className="secondary-button" type="button" onClick={onRetry}>もう一度取得する</button>}
    </AiResultMessage>
  );
}
