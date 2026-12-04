import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { AI_APPS } from "../app-shell-model";
import { HOME_APP_READINESS_LABEL, homeAiStatus } from "../feature-availability";
import { useFeatureAvailability } from "../feature-availability-hooks";
import { useGardens } from "../garden-hooks";
import { GardenSelector } from "../garden-selector";
import { shellGardenStatus } from "../garden-model";
import { usePlainGardenChoice } from "../plain-garden-choice";
import { Link, useLocation } from "react-router";
import "../file-upload/styles.css";

export function meta() {
  return [
    { title: "ホーム | minori" },
    { name: "description", content: "minoriのAI Appホーム" },
  ];
}

export default function Home() {
  const session = useSession();
  const gardens = useGardens({
    enabled: session.state.kind === "authenticated",
    identityKey: session.state.kind === "authenticated" ? session.state.session.user.id : "",
    onUnauthorized: session.refresh,
  });
  const features = useFeatureAvailability({
    enabled: session.state.kind === "authenticated",
    identityKey: session.state.kind === "authenticated" ? session.state.session.user.id : "",
    onUnauthorized: session.refresh,
  });
  const location = useLocation();
  const plainGarden = usePlainGardenChoice(gardens, location);
  if (session.state.kind !== "authenticated") {
    return <SessionEntry state={session.state} refresh={session.refresh} />;
  }

  const aiStatus = homeAiStatus(AI_APPS, features.state, gardens.state.kind);

  return (
    <AppFrame
      active="home"
      user={session.state.session.user}
      gardenStatus={shellGardenStatus(gardens.state)}
      onUserAction={session.recordActivity}
    >
      <section className="home-hero" aria-labelledby="home-title">
        <div>
          <p className="eyebrow">MINORI WORKSPACE</p>
          <h1 id="home-title">おかえりなさい。<span className="home-hero__name">{session.state.session.user.name}</span></h1>
          <p>保育のことばとアイデアを、ひとつずつ育てる場所です。</p>
        </div>
        <div className="home-hero__status" role="status">
          {aiStatus.notice === null ? null : (
            <div className="home-hero__note">
              <span aria-hidden="true">葉</span>
              <div>
                <strong>{aiStatus.notice.title}</strong>
                <p>{aiStatus.notice.body}</p>
                {aiStatus.notice.kind === "status_failed" ? (
                  <button type="button" aria-disabled={features.retrying} onClick={features.refresh}>{features.retrying ? "確認しています…" : "もう一度確認する"}</button>
                ) : null}
              </div>
            </div>
          )}
        </div>
      </section>

      <GardenSelector
        state={gardens.state}
        onSelect={plainGarden.chooseGarden}
        onRetry={gardens.refresh}
      />

      <section className="app-section" aria-labelledby="apps-title">
        <div className="section-heading">
          <div>
            <p className="step-label">AI APPS</p>
            <h2 id="apps-title">使いたいサポートを選ぶ</h2>
          </div>
          <span className="section-count">{AI_APPS.length} Apps</span>
        </div>
        <div className="ai-app-grid">
          {aiStatus.apps.map(({ app, readiness }) => (
            <article className={`ai-app-card ai-app-card--${app.id}`} key={app.id}>
              <div className="ai-app-card__topline">
                <span className="ai-app-card__mark" aria-hidden="true">{app.mark}</span>
                <span className="coming-soon">{HOME_APP_READINESS_LABEL[readiness]}</span>
              </div>
              <h3>{app.name}</h3>
              <p>{app.description}</p>
              {app.href === null ? (
                <button type="button" disabled aria-disabled="true">準備中</button>
              ) : (
                <Link className="ai-app-card__action" to={app.href}>入力画面を開く</Link>
              )}
            </article>
          ))}
        </div>
      </section>
      <Link className="file-upload-home-link" to="/image-prep">画像を準備する</Link>
    </AppFrame>
  );
}
