import "../compose-screen.css";
import "../ai-results/results.css";

import { AppFrame, SessionEntry } from "../app-shell";
import { ComposeHeading } from "../compose-heading";
import { AiResultDisclaimer } from "../ai-result-disclaimer";
import { ExternalAiConsentGate } from "../consent/external-ai";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { GardenSelector } from "../garden-selector";
import type { GardenState } from "../garden-model";
import { illustCompose } from "../illust-compose/definition";
import { ImageComposeForm } from "../image-generation/compose-form";
import { useImageRunGardenChoice } from "../image-generation/garden-choice";
import { usePageParams } from "../platform/use-page-params";
import { useLocation } from "react-router";

export function meta() {
  return [
    { title: "イラスト | minori" },
    { name: "description", content: "イラストの内容と画風の入力と確認" },
  ];
}

function IllustGardenMessage({ state }: { readonly state: GardenState }) {
  if (state.kind === "loading") return <p className="form-message" role="status">園情報を確認しています…</p>;
  if (state.kind === "unconnected") return <p className="form-message" role="status">園情報の接続準備中です。現在は入力を始められません。</p>;
  if (state.kind === "empty") return <p className="form-message form-message--error" role="alert">所属している園がありません。園への招待を確認してください。</p>;
  if (state.kind === "failed") return <p className="form-message form-message--error" role="alert">{state.message}</p>;
  return null;
}

export default function Illust() {
  const session = useSession();
  const [searchParams, setSearchParams] = usePageParams();
  const user = session.state.kind === "authenticated" ? session.state.session.user : null;
  const gardens = useGardens({
    enabled: user !== null,
    identityKey: user?.id ?? "",
    onUnauthorized: session.refresh,
  });
  const location = useLocation();
  const imageGarden = useImageRunGardenChoice(gardens, searchParams, location);
  const gardenState = imageGarden.gardenState;
  const selectedGardenId = gardenState.kind === "ready" ? gardenState.selectedGardenId : "";
  const scopeKey = JSON.stringify([user?.id ?? "", selectedGardenId]);

  function chooseGarden(gardenId: string) {
    if (gardenState.kind !== "ready" || gardenId === selectedGardenId ||
        !gardenState.gardens.some((garden) => garden.id === gardenId)) return;
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("runId");
      next.delete("organizationId");
      return next;
    }, { scroll: "top", replace: true });
    imageGarden.chooseGarden(gardenId);
  }

  if (session.state.kind !== "authenticated" || user === null) {
    return <SessionEntry {...session} />;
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
          featureId="illust"
          back={{ destination: "ホーム" }}
          title={["イラストを", "整える"]}
          lede="内容と画風を入力して、イラストの下書きを整えます。"
          notice={{
            summary: "AIの出力は下書きです",
            details: "利用可能な状態を確認してから生成できます。生成した画像は、使う前に人が確認してください。",
          }}
        />

        {gardenState.kind === "ready" ? (
          <ExternalAiConsentGate userId={user.id} onUnauthorized={session.refresh} savedResultOpen={searchParams.has("runId")}>
            <ImageComposeForm
              key={scopeKey}
              definition={illustCompose}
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
            <IllustGardenMessage state={gardenState} />
          </>
        )}
        <AiResultDisclaimer />
      </div>
    </AppFrame>
  );
}
