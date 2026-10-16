import "../seisaku-compose/styles.css";

import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { GardenSelector } from "../garden-selector";
import { shellGardenStatus, type GardenState } from "../garden-model";
import { SeisakuComposeForm } from "../seisaku-compose/components";
import { Link } from "react-router";

export function meta() {
  return [
    { title: "製作レシピ | minori" },
    { name: "description", content: "製作レシピの材料入力と手動編集" },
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
  const selectedGardenId = gardens.state.kind === "ready" ? gardens.state.selectedGardenId : "";
  const scopeKey = JSON.stringify([user?.id ?? "", selectedGardenId]);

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
      <div className="seisaku-compose-page">
        <header className="seisaku-compose-heading">
          <Link className="seisaku-compose-back" to="/runs">← AI結果へ戻る</Link>
          <p className="eyebrow">SEISAKU</p>
          <h1>製作レシピを整える</h1>
          <p>素材、対象年齢、季節を入力し、レシピの各項目を手動で整えます。生成・公開はまだ行いません。</p>
          <section className="seisaku-compose-policy" aria-labelledby="seisaku-policy-title">
            <p className="step-label">CURRENT LIMITS</p>
            <h2 id="seisaku-policy-title">生成・公開・課金・永続保存は無効です</h2>
            <p className="seisaku-compose-policy__text">この画面は入力と手動編集だけを提供します。入力本文はURL・ログ・ブラウザストレージへ保存しません。</p>
          </section>
        </header>

        {gardens.state.kind === "ready" ? (
          <SeisakuComposeForm
            key={scopeKey}
            gardenState={gardens.state}
            onSelectGarden={gardens.choose}
            onRefreshGardens={gardens.refresh}
          />
        ) : (
          <>
            <GardenSelector state={gardens.state} onSelect={gardens.choose} onRetry={gardens.refresh} />
            <SeisakuGardenMessage state={gardens.state} />
          </>
        )}
      </div>
    </AppFrame>
  );
}
