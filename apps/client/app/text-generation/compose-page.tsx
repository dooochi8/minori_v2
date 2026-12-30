import "../compose-screen.css";
import "../shared-form/styles.css";

import { Fragment, type ReactNode } from "react";
import { useLocation } from "react-router";

import { AiResultDisclaimer } from "../ai-result-disclaimer";
import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { ComposeHeading, type ComposeNotice } from "../compose-heading";
import { ExternalAiConsentGate } from "../consent/external-ai";
import { useGardens } from "../garden-hooks";
import type { GardenRecheck, GardenState } from "../garden-model";
import { GardenSelector } from "../garden-selector";
import { useTextRunGardenChoice } from "./garden-choice";
import { usePageParams } from "../platform/use-page-params";

export interface TextComposeFormProps {
  readonly gardenState: Extract<GardenState, { readonly kind: "ready" }>;
  readonly userId: string;
  readonly onUnauthorized: () => void;
  readonly onSelectGarden: (gardenId: string) => void;
  readonly onRefreshGardens: () => void;
  readonly onRecheckGardens: () => Promise<GardenRecheck>;
}

function GardenMessage({ state }: { readonly state: GardenState }) {
  switch (state.kind) {
    case "loading":
      return <p className="form-message" role="status">園情報を確認しています…</p>;
    case "unconnected":
      return <p className="form-message" role="status">園情報の接続準備中です。現在は入力を始められません。</p>;
    case "empty":
      return <p className="form-message form-message--error" role="alert">所属している園がありません。園への招待を確認してください。</p>;
    case "failed":
      return <p className="form-message form-message--error" role="alert">{state.message}</p>;
    case "ready":
      return null;
  }
}

export type OtherGardenRun =
  | { readonly kind: "open" }
  | { readonly kind: "block"; readonly message: string };

export function TextComposePage({ title, lede, notice, otherGardenRun, form }: {
  readonly title: readonly string[];
  readonly lede: string;
  readonly notice: ComposeNotice;
  readonly otherGardenRun: OtherGardenRun;
  readonly form: (props: TextComposeFormProps) => ReactNode;
}) {
  const session = useSession();
  const user = session.state.kind === "authenticated" ? session.state.session.user : null;
  const gardens = useGardens({
    enabled: user !== null,
    identityKey: user?.id ?? "",
    onUnauthorized: session.refresh,
  });
  const [params, setParams] = usePageParams();
  const location = useLocation();
  const textGarden = useTextRunGardenChoice(gardens, params, location);
  const { gardenState } = textGarden;

  function chooseGarden(gardenId: string) {
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.delete("runId");
      next.delete("organizationId");
      return next;
    }, { scroll: "top" });
    textGarden.chooseGarden(gardenId);
  }

  if (user === null) return <SessionEntry state={session.state} refresh={session.refresh} />;

  const blockedMessage = otherGardenRun.kind === "block" && gardenState.kind === "ready"
    && params.has("runId") && params.get("organizationId") !== gardenState.selectedGardenId ? otherGardenRun.message : null;

  return (
    <AppFrame active="home" user={user} gardenState={gardenState} onUserAction={session.recordActivity}>
      <div className="compose-page">
        <ComposeHeading back={{ destination: "ホーム" }} title={title} lede={lede} notice={notice} />
        {gardenState.kind === "ready" && blockedMessage === null ? (
          <ExternalAiConsentGate userId={user.id} onUnauthorized={session.refresh} savedResultOpen={params.has("runId")}>
            <Fragment key={JSON.stringify([user.id, gardenState.selectedGardenId])}>
              {form({
                gardenState,
                userId: user.id,
                onUnauthorized: session.refresh,
                onSelectGarden: chooseGarden,
                onRefreshGardens: gardens.refresh,
                onRecheckGardens: gardens.revalidate,
              })}
            </Fragment>
          </ExternalAiConsentGate>
        ) : (
          <>
            <GardenSelector state={gardenState} onSelect={chooseGarden} onRetry={gardens.refresh} />
            {blockedMessage === null
              ? <GardenMessage state={gardenState} />
              : <p className="form-message form-message--error" role="alert">{blockedMessage}</p>}
          </>
        )}
        <AiResultDisclaimer />
      </div>
    </AppFrame>
  );
}
