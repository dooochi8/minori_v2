import { Link } from "react-router";
import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { shellGardenStatus } from "../garden-model";
import { GardenSelector } from "../garden-selector";
import { ImageUploadPanel } from "../file-upload/components";
import "../file-upload/styles.css";

export function meta() {
  return [{ title: "画像を準備 | minori AI" }, { name: "description", content: "minori AIの画像アップロード準備" }];
}

export default function Unlimited() {
  const session = useSession();
  const userId = session.state.kind === "authenticated" ? session.state.session.user.id : "";
  const gardens = useGardens({ enabled: session.state.kind === "authenticated", identityKey: userId, onUnauthorized: session.refresh });
  if (session.state.kind !== "authenticated") return <SessionEntry state={session.state} refresh={session.refresh} />;
  return <AppFrame active="home" user={session.state.session.user}
    gardenStatus={shellGardenStatus(gardens.state)} onUserAction={session.recordActivity}>
    <div className="file-upload-page">
      <header className="settings-heading">
        <Link to="/">← ホームへ戻る</Link>
        <p className="eyebrow">MINORI AI</p><h1>画像を準備する</h1>
        <p>画像の選択とアップロードの準備画面です。AI相談・生成・検索・課金はまだ行いません。サーバー未設定時はアップロードできません。</p>
      </header>
      {gardens.state.kind === "ready" ? <ImageUploadPanel
        key={JSON.stringify([userId, gardens.state.selectedGardenId])}
        userId={userId} gardenState={gardens.state} onSelectGarden={gardens.choose}
        onRefreshGardens={gardens.refresh} onUnauthorized={session.refresh} /> :
        <GardenSelector state={gardens.state} onSelect={gardens.choose} onRetry={gardens.refresh} />}
    </div>
  </AppFrame>;
}
