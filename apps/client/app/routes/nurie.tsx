import "../nurie-compose/styles.css";

import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { GardenSelector } from "../garden-selector";
import { shellGardenStatus, type GardenState } from "../garden-model";
import { NurieComposeForm } from "../nurie-compose/components";
import { Link } from "react-router";

export function meta() {
  return [
    { title: "ぬりえ | minori" },
    { name: "description", content: "ぬりえのテーマ入力と確認" },
  ];
}

function NurieGardenMessage({ state }: { readonly state: GardenState }) {
  if (state.kind === "loading") return <p className="form-message" role="status">園情報を確認しています…</p>;
  if (state.kind === "unconnected") return <p className="form-message" role="status">園情報の接続準備中です。現在は入力を始められません。</p>;
  if (state.kind === "empty") return <p className="form-message form-message--error" role="alert">所属している園がありません。園への招待を確認してください。</p>;
  if (state.kind === "failed") return <p className="form-message form-message--error" role="alert">{state.message}</p>;
  return null;
}

export default function Nurie() {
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
      <div className="nurie-compose-page">
        <header className="nurie-compose-heading">
          <Link className="nurie-compose-back" to="/runs">← AI結果へ戻る</Link>
          <p className="eyebrow">NURIE</p>
          <h1>ぬりえを整える</h1>
          <p>テーマと対象年齢を入力します。生成・公開はまだ行いません。</p>
          <section className="nurie-compose-policy" aria-labelledby="nurie-policy-title">
            <p className="step-label">CURRENT LIMITS</p>
            <h2 id="nurie-policy-title">生成・公開・課金・永続保存は無効です</h2>
            <p className="nurie-compose-policy__text">この画面は入力と確認だけを提供します。入力本文はURL・ログ・ブラウザストレージへ保存しません。</p>
          </section>
        </header>

        {gardens.state.kind === "ready" ? (
          <NurieComposeForm
            key={scopeKey}
            gardenState={gardens.state}
            onSelectGarden={gardens.choose}
            onRefreshGardens={gardens.refresh}
          />
        ) : (
          <>
            <GardenSelector state={gardens.state} onSelect={gardens.choose} onRetry={gardens.refresh} />
            <NurieGardenMessage state={gardens.state} />
          </>
        )}
      </div>
    </AppFrame>
  );
}
