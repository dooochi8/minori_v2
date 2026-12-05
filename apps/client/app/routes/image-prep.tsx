import { useLocation } from "react-router";
import { usePlainGardenChoice } from "../plain-garden-choice";
import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { shellGardenStatus } from "../garden-model";
import { GardenSelector } from "../garden-selector";
import { ImageUploadPanel } from "../file-upload/components";
import { IMAGE_PREP_PURPOSE } from "../file-upload/purpose";
import { PhraseText } from "../phrase-text";
import "../file-upload/styles.css";
import { BackLink } from "../back-link";

export function meta() {
  return [{ title: "画像を準備 | minori" }, { name: "description", content: "画像ファイルの選択とアップロード準備" }];
}

export default function ImagePrep() {
  const session = useSession();
  const userId = session.state.kind === "authenticated" ? session.state.session.user.id : "";
  const gardens = useGardens({ enabled: session.state.kind === "authenticated", identityKey: userId, onUnauthorized: session.refresh });
  const location = useLocation();
  const plainGarden = usePlainGardenChoice(gardens, location);
  if (session.state.kind !== "authenticated") return <SessionEntry state={session.state} refresh={session.refresh} />;
  return <AppFrame active="home" user={session.state.session.user}
    gardenStatus={shellGardenStatus(gardens.state)} onUserAction={session.recordActivity}>
    <div className="file-upload-page">
      <header className="settings-heading">
        <BackLink to="/" destination="ホーム" />
        <p className="eyebrow">画像</p><h1><PhraseText phrases={["画像を", "準備する"]} /></h1>
        <p>{IMAGE_PREP_PURPOSE}</p>
      </header>
      {gardens.state.kind === "ready" ? <ImageUploadPanel
        key={JSON.stringify([userId, gardens.state.selectedGardenId])}
        userId={userId} gardenState={gardens.state} onSelectGarden={plainGarden.chooseGarden}
        onRefreshGardens={gardens.refresh} onUnauthorized={session.refresh} /> :
        <GardenSelector state={gardens.state} onSelect={plainGarden.chooseGarden} onRetry={gardens.refresh} />}
    </div>
  </AppFrame>;
}
