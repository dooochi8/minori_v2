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
import { SeisakuComposeForm } from "../seisaku-compose/components";
import { useLocation, useSearchParams } from "react-router";
import { useTextRunGardenChoice } from "../text-generation/garden-choice";

export function meta() {
  return [
    { title: "製作レシピ | minori" },
    { name: "description", content: "製作レシピの材料入力と下書き編集" },
  ];
}

function SeisakuGardenMessage({ state }: { readonly state: GardenState }) {
  if (state.kind === "loading") return <p className="form-message" role="status">園情報を確認しています…</p>;
  if (state.kind === "unconnected") return <p className="form-message" role="status">園情報の接続準備中です。現在は入力を始められません。</p>;
  if (state.kind === "empty") return <p className="form-message form-message--error" role="alert">所属している園がありません。園への招待を確認してください。</p>;
  if (state.kind === "failed") return <p className="form-message form-message--error" role="alert">{state.message}</p>;
  return null;
}

export default function Seisaku() {
  const session = useSession();
  const user = session.state.kind === "authenticated" ? session.state.session.user : null;
  const gardens = useGardens({
    enabled: user !== null,
    identityKey: user?.id ?? "",
    onUnauthorized: session.refresh,
  });
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const textGarden = useTextRunGardenChoice(gardens, params, location);
  const gardenState = textGarden.gardenState;
  const selectedGardenId = gardenState.kind === "ready" ? gardenState.selectedGardenId : "";

  function chooseGarden(gardenId: string) {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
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
          title={["製作レシピを", "整える"]}
          lede="素材、対象年齢、季節をもとに、レシピの下書きを整えます。"
          notice={{
            summary: "AIの出力は下書きです",
            details: "材料と年齢の前提、安全注意は人が確認してください。生成後の下書きは自動保存され、版の保存・コピー・園内共有ができます。入力本文はURL・ブラウザストレージへ保存しません。",
          }}
        />

        {gardenState.kind === "ready" ? (
          <ExternalAiConsentGate userId={user.id} onUnauthorized={session.refresh} savedResultOpen={params.has("runId")}>
            <SeisakuComposeForm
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
            <SeisakuGardenMessage state={gardenState} />
          </>
        )}
        <AiResultDisclaimer />
      </div>
    </AppFrame>
  );
}
