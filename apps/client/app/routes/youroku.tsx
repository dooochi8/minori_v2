import "../compose-screen.css";
import "../youroku-compose/styles.css";
import "../shared-form/styles.css";

import { AppFrame, SessionEntry } from "../app-shell";
import { ComposeHeading } from "../compose-heading";
import { AiResultDisclaimer } from "../ai-result-disclaimer";
import { ExternalAiConsentGate } from "../consent/external-ai";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { GardenSelector } from "../garden-selector";
import type { GardenState } from "../garden-model";
import { YourokuComposeForm } from "../youroku-compose/components";
import { useLocation, useSearchParams } from "react-router";
import { useTextRunGardenChoice } from "../text-generation/garden-choice";

export function meta() {
  return [
    { title: "指導要録 | minori" },
    { name: "description", content: "指導要録の文案と校正を下書きとして整える" },
  ];
}

function YourokuGardenMessage({ state }: { readonly state: GardenState }) {
  if (state.kind === "loading") return <p className="form-message" role="status">園情報を確認しています…</p>;
  if (state.kind === "unconnected") return <p className="form-message" role="status">園情報の接続準備中です。現在は入力を始められません。</p>;
  if (state.kind === "empty") return <p className="form-message form-message--error" role="alert">所属している園がありません。園への招待を確認してください。</p>;
  if (state.kind === "failed") return <p className="form-message form-message--error" role="alert">{state.message}</p>;
  return null;
}

export default function Youroku() {
  const session = useSession();
  const [params, setParams] = useSearchParams();
  const user = session.state.kind === "authenticated" ? session.state.session.user : null;
  const gardens = useGardens({
    enabled: user !== null,
    identityKey: user?.id ?? "",
    onUnauthorized: session.refresh,
  });
  const location = useLocation();
  const textGarden = useTextRunGardenChoice(gardens, params, location);
  const gardenState = textGarden.gardenState;
  const selectedGardenId = gardenState.kind === "ready" ? gardenState.selectedGardenId : "";
  const mismatchedGarden = params.has("runId") && params.get("organizationId") !== selectedGardenId;
  function chooseGarden(gardenId: string) {
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.delete("runId");
      next.delete("organizationId");
      return next;
    });
    textGarden.chooseGarden(gardenId);
  }
  const scopeKey = JSON.stringify([user?.id ?? "", selectedGardenId]);

  if (session.state.kind !== "authenticated" || user === null) {
    return <SessionEntry state={session.state} refresh={session.refresh} />;
  }

  return (
    <AppFrame
      active="home"
      user={user}
      gardenState={gardenState}
      onUserAction={session.recordActivity}
    >
      <div className="compose-page">
        <ComposeHeading
          back={{ destination: "ホーム" }}
          title={["指導要録を", "整える"]}
          lede="学年と今年のエピソード、任意の前年度記録を入力し、文案と校正を整えます。"
          notice={{
            summary: "入力にない成長や診断は加えません",
            details: "人の確認前は下書きとして扱います。公開状態を確認してから生成します。結果と編集内容は人が確認してください。完成や提出済みにはしません。生成後の文案と校正は自動保存されます。版の保存・コピー・園内共有の前にも内容を確認してください。",
          }}
        />

        {gardenState.kind === "ready" && !mismatchedGarden ? (
          <ExternalAiConsentGate userId={user.id} onUnauthorized={session.refresh} savedResultOpen={params.has("runId")}>
            <YourokuComposeForm
              key={scopeKey}
              gardenState={gardenState}
              userId={user.id}
              onUnauthorized={session.refresh}
              onSelectGarden={chooseGarden}
              onRefreshGardens={gardens.refresh}
              onRecheckGardens={gardens.revalidate}
            />
          </ExternalAiConsentGate>
        ) : (
          <>
            <GardenSelector state={gardenState} onSelect={chooseGarden} onRetry={gardens.refresh} />
            {mismatchedGarden && gardenState.kind === "ready" ? <p className="form-message form-message--error" role="alert">園と実行結果が一致しません。所属する園を選び直してください。</p> : <YourokuGardenMessage state={gardenState} />}
          </>
        )}
        <AiResultDisclaimer />
      </div>
    </AppFrame>
  );
}
