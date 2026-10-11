import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { AI_APPS } from "../app-shell-model";
import { useGardens } from "../garden-hooks";
import { GardenSelector } from "../garden-selector";
import type { GardenState } from "../garden-model";
import { Link } from "react-router";
import "../file-upload/styles.css";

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
  const gardens = useGardens({
    enabled: session.state.kind === "authenticated",
    identityKey: session.state.kind === "authenticated" ? session.state.session.user.id : "",
    onUnauthorized: session.refresh,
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
          <h1 id="home-title">おかえりなさい。<span className="home-hero__name">{session.state.session.user.name}</span></h1>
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
                <span className="coming-soon">{app.id === "mail" ? "入力可能" : app.id === "unlimited" ? "画像の準備" : "準備中"}</span>
              </div>
              <h3>{app.name}</h3>
              <p>{app.description}</p>
              {app.id === "mail" ? (
                <Link
                  to="/ai/mail"
                  className="ai-app-card__mail-link"
                  style={{
                    minHeight: "2.75rem",
                    marginTop: "auto",
                    padding: "0.65rem 0.8rem",
                    display: "grid",
                    placeItems: "center",
                    border: "1px solid var(--app-accent-strong)",
                    borderRadius: "0.75rem",
                    color: "var(--app-on-accent)",
                    background: "var(--app-accent-strong)",
                    fontSize: "0.8125rem",
                    fontWeight: 750,
                    textDecoration: "none",
                  }}
                >
                  入力画面を開く
                </Link>
              ) : app.id === "unlimited" ? (
                <Link className="file-upload-home-link" to="/ai/unlimited">画像を準備する</Link>
              ) : (
                <button type="button" disabled aria-disabled="true">準備中</button>
              )}
            </article>
          ))}
        </div>
      </section>
    </AppFrame>
  );
}
