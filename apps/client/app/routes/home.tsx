import { useCallback } from "react";

import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { AI_APPS } from "../app-shell-model";
import { useGardens } from "../garden-hooks";
import { GardenSelector } from "../garden-selector";
import type { GardenState } from "../garden-model";

export function meta() {
  return [
    { title: "ホーム | minori" },
    { name: "description", content: "minoriのAI Appホーム" },
  ];
}

const appMarks: Record<string, string> = {
  mail: "✉",
  seisaku: "✂",
  nurie: "◌",
  illust: "◇",
  unlimited: "✦",
  youroku: "▤",
};

function shellGardenStatus(state: GardenState): "unconnected" | "empty" | "failed" | "ready" {
  if (state.kind === "loading" || state.kind === "unconnected") return "unconnected";
  if (state.kind === "empty") return "empty";
  if (state.kind === "failed") return "failed";
  return "ready";
}

export default function Home() {
  const session = useSession();
  const onGardenUnauthorized = useCallback(
    () => session.markSignedOut("Sessionの有効期限が切れました。ログインし直してください。"),
    [session.markSignedOut],
  );
  const gardens = useGardens({
    enabled: session.state.kind === "authenticated",
    onUnauthorized: onGardenUnauthorized,
  });
  if (session.state.kind !== "authenticated") {
    return <SessionEntry state={session.state} refresh={session.refresh} />;
  }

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
          <h1 id="home-title">おかえりなさい、{session.state.session.user.name}。</h1>
          <p>保育のことばとアイデアを、ひとつずつ育てる場所です。</p>
        </div>
        <div className="home-hero__note">
          <span aria-hidden="true">葉</span>
          <p><strong>今日のホーム</strong>AI Appは接続準備中です。現在は実行できません。</p>
        </div>
      </section>

      <GardenSelector
        state={gardens.state}
        onSelect={gardens.choose}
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
          {AI_APPS.map((app) => (
            <article className={`ai-app-card ai-app-card--${app.id}`} key={app.id}>
              <div className="ai-app-card__topline">
                <span className="ai-app-card__mark" aria-hidden="true">{appMarks[app.id]}</span>
                <span className="coming-soon">準備中</span>
              </div>
              <h3>{app.name}</h3>
              <p>{app.description}</p>
              <button type="button" disabled aria-disabled="true">準備中</button>
            </article>
          ))}
        </div>
      </section>
    </AppFrame>
  );
}
