import "../youroku-compose/styles.css";

import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { GardenSelector } from "../garden-selector";
import { shellGardenStatus, type GardenState } from "../garden-model";
import { YourokuComposeForm } from "../youroku-compose/components";
import { Link } from "react-router";

export function meta() {
  return [
    { title: "指導要録 | minori" },
    { name: "description", content: "指導要録の文案と校正を手動で整える" },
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
      <div className="youroku-compose-page">
        <header className="youroku-compose-heading">
          <Link className="youroku-compose-back" to="/runs">← AI結果へ戻る</Link>
          <p className="eyebrow">YOUROKU</p>
          <h1>指導要録を整える</h1>
          <p>学年と今年のエピソード、任意の前年度記録を入力し、文案と校正を手動で整えます。生成・提出はまだ行いません。人の確認前は下書きです。</p>
          <section className="youroku-compose-policy" aria-labelledby="youroku-policy-title">
            <p className="step-label">CURRENT LIMITS</p>
            <h2 id="youroku-policy-title">生成・提出・課金・永続保存は無効です</h2>
            <p className="youroku-compose-policy__text">この画面は入力と手動編集だけを提供します。入力本文はURL・ログ・ブラウザストレージへ保存しません。完成や提出済みにはしません。</p>
          </section>
        </header>

        {gardens.state.kind === "ready" ? (
          <YourokuComposeForm
            key={scopeKey}
            gardenState={gardens.state}
            onSelectGarden={gardens.choose}
            onRefreshGardens={gardens.refresh}
          />
        ) : (
          <>
            <GardenSelector state={gardens.state} onSelect={gardens.choose} onRetry={gardens.refresh} />
            <YourokuGardenMessage state={gardens.state} />
          </>
        )}
      </div>
    </AppFrame>
  );
}
