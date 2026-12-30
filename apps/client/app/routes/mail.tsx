import "../compose-screen.css";
import "../shared-form/styles.css";

import { AppFrame, SessionEntry } from "../app-shell";
import { ComposeHeading } from "../compose-heading";
import { AiResultDisclaimer } from "../ai-result-disclaimer";
import { ExternalAiConsentGate } from "../consent/external-ai";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { GardenSelector } from "../garden-selector";
import type { GardenState } from "../garden-model";
import { MailComposeForm } from "../mail-compose/components";
import { mailComposeReturn, mailResultScopeInvalid } from "../mail-compose/generation-model";
import { useMailGardenChoice } from "../mail-compose/garden-choice";
import { usePageParams } from "../platform/use-page-params";
import { useLocation, Link } from "react-router";

export function meta() {
  return [
    { title: "メール返信 | minori" },
    { name: "description", content: "メール返信の材料入力と手動編集" },
  ];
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
  const [searchParams, setSearchParams] = usePageParams();
  const sourceRunId = searchParams.get("sourceRunId") ?? "";
  const sourceOrganizationId = searchParams.get("organizationId") ?? "";
  const user = session.state.kind === "authenticated" ? session.state.session.user : null;
  const gardens = useGardens({
    enabled: user !== null,
    identityKey: user?.id ?? "",
    onUnauthorized: session.refresh,
  });
  const location = useLocation();
  const mailGarden = useMailGardenChoice(gardens, searchParams, location);
  const gardenState = mailGarden.gardenState;
  const selectedGardenId = gardenState.kind === "ready" ? gardenState.selectedGardenId : "";
  const runScopeInvalid = mailResultScopeInvalid(gardenState, searchParams);
  const sourceScopeReady = sourceRunId.length > 0 && sourceOrganizationId.length > 0 && selectedGardenId === sourceOrganizationId;
  const composeReturn = mailComposeReturn(gardenState, searchParams);
  const scopeKey = JSON.stringify([user?.id ?? "", selectedGardenId, sourceRunId, sourceRunId ? sourceOrganizationId : ""]);

  function chooseGarden(gardenId: string) {
    if (gardenId === selectedGardenId) return;
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("runId");
      next.delete("sourceRunId");
      next.delete("organizationId");
      return next;
    }, { scroll: "top" });
    mailGarden.chooseGarden(gardenId);
  }

  if (session.state.kind !== "authenticated" || user === null) {
    return <SessionEntry state={session.state} refresh={session.refresh} />;
  }

  return (
    <AppFrame
      active={composeReturn.navigation}
      user={user}
      gardenState={gardens.state}
      onUserAction={session.recordActivity}
    >
      <div className="compose-page">
        <ComposeHeading
          back={composeReturn.navigation === "runs" ? { destination: "AI結果の詳細", to: composeReturn.to } : { destination: "ホーム" }}
          title={["メール返信を", "整える"]}
          lede="受信メールと返信の要点を確認し、件名と本文の下書きを整えます。"
          notice={{
            summary: "送信前に文面を確認してください",
            details: "メールは送信しません。作成した文面は送信前に確認してください。生成できる環境でのみ下書きを作成できます。入力材料と生成前の手動編集は再読み込みで失われます。生成後の下書きは自動保存され、同じ結果から再開できます。",
          }}
        />

        {runScopeInvalid ? (
          <p className="form-message form-message--error" role="alert">この結果の園を確認できません。所属する園のメール画面から開き直してください。<Link to="/ai/mail">メール入力を開く</Link></p>
        ) : gardenState.kind === "ready" ? (
          <ExternalAiConsentGate userId={user.id} onUnauthorized={session.refresh} savedResultOpen={searchParams.has("runId")}>
            <MailComposeForm
              key={scopeKey}
              gardenState={gardenState}
              onSelectGarden={chooseGarden}
              onRefreshGardens={gardens.refresh}
              onRecheckGardens={gardens.revalidate}
              sourceRunId={sourceRunId}
              sourceOrganizationId={sourceOrganizationId}
              sourceScopeReady={sourceScopeReady}
              userId={user.id}
              onUnauthorized={session.refresh}
            />
          </ExternalAiConsentGate>
        ) : (
          <>
            <GardenSelector state={gardenState} onSelect={chooseGarden} onRetry={gardens.refresh} />
            <MailGardenMessage state={gardenState} />
          </>
        )}
        <AiResultDisclaimer />
      </div>
    </AppFrame>
  );
}
