import "../mail-compose/styles.css";

import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { GardenSelector } from "../garden-selector";
import type { GardenState } from "../garden-model";
import { MailComposeForm } from "../mail-compose/components";
import { useSearchParams, Link } from "react-router";

export function meta() {
  return [
    { title: "メール返信 | minori" },
    { name: "description", content: "メール返信の材料入力と手動編集" },
  ];
}

function shellGardenStatus(state: GardenState): "unconnected" | "empty" | "failed" | "ready" {
  if (state.kind === "loading" || state.kind === "unconnected") return "unconnected";
  if (state.kind === "empty") return "empty";
  if (state.kind === "failed") return "failed";
  return "ready";
}

function MailGardenMessage({ state }: { readonly state: GardenState }) {
  if (state.kind === "loading") return <p className="form-message" role="status">園情報を確認しています…</p>;
  if (state.kind === "unconnected") return <p className="form-message" role="status">園情報の接続準備中です。現在は元の結果を確認できません。</p>;
  if (state.kind === "empty") return <p className="form-message form-message--error" role="alert">所属している園がありません。園への招待を確認してください。</p>;
  if (state.kind === "failed") return <p className="form-message form-message--error" role="alert">{state.message}</p>;
  return null;
}

export default function Mail() {
  const session = useSession();
  const [searchParams] = useSearchParams();
  const sourceRunId = searchParams.get("sourceRunId") ?? "";
  const sourceOrganizationId = searchParams.get("organizationId") ?? "";
  const user = session.state.kind === "authenticated" ? session.state.session.user : null;
  const gardens = useGardens({
    enabled: user !== null,
    identityKey: user?.id ?? "",
    onUnauthorized: session.refresh,
  });
  const selectedGardenId = gardens.state.kind === "ready" ? gardens.state.selectedGardenId : "";
  const sourceScopeReady = sourceRunId.length > 0 && sourceOrganizationId.length > 0 && selectedGardenId === sourceOrganizationId;
  const scopeKey = JSON.stringify([user?.id ?? "", selectedGardenId, sourceRunId, sourceOrganizationId]);

  if (session.state.kind !== "authenticated" || user === null) {
    return <SessionEntry state={session.state} refresh={session.refresh} />;
  }

  return (
    <AppFrame
      active="runs"
      user={user}
      gardenStatus={shellGardenStatus(gardens.state)}
      onUserAction={session.recordActivity}
    >
      <div className="mail-compose-page">
        <header className="mail-compose-heading">
          <Link className="mail-compose-back" to="/runs">← AI結果へ戻る</Link>
          <p className="eyebrow">MAIL REPLY</p>
          <h1>メール返信を整える</h1>
          <p>受信メールと返信の要点を入力し、件名と本文を手動で整えます。生成・送信はまだ行いません。</p>
          <section className="mail-compose-policy" aria-labelledby="mail-policy-title">
            <p className="step-label">CURRENT LIMITS</p>
            <h2 id="mail-policy-title">生成・送信・課金・永続保存は無効です</h2>
            <p className="mail-compose-policy__text">この画面は入力と手動編集だけを提供します。入力本文はURL・ログ・ブラウザストレージへ保存しません。</p>
          </section>
        </header>

        {gardens.state.kind === "ready" ? (
          <MailComposeForm
            key={scopeKey}
            gardenState={gardens.state}
            onSelectGarden={gardens.choose}
            onRefreshGardens={gardens.refresh}
            sourceRunId={sourceRunId}
            sourceOrganizationId={sourceOrganizationId}
            sourceScopeReady={sourceScopeReady}
            userId={user.id}
            onUnauthorized={session.refresh}
          />
        ) : (
          <>
            <GardenSelector state={gardens.state} onSelect={gardens.choose} onRetry={gardens.refresh} />
            <MailGardenMessage state={gardens.state} />
          </>
        )}
      </div>
    </AppFrame>
  );
}
