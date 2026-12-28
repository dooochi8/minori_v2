import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { AI_APPS } from "../app-shell-model";
import { HOME_AI_NOTICE_TONE, HOME_APP_READINESS_LABEL, homeAiStatus, homeAppAction } from "../home-ai-status";
import { useFeatureAvailability } from "../feature-availability-hooks";
import { useGardens } from "../garden-hooks";
import { GardenApplicationEntry } from "../garden-applications/components";
import { GardenSelector } from "../garden-selector";
import { usePlainGardenChoice } from "../plain-garden-choice";
import { motion } from "motion/react";
import { useRef } from "react";
import { Link, useLocation } from "react-router";
import { ScreenLink } from "../screen-transition";
import { useFocusOnChange } from "../platform/use-focus-on-change";
import { usePrefersReducedMotion } from "../platform/use-prefers-reduced-motion";
import { IMAGE_PREP_PURPOSE } from "../file-upload/purpose";
import { PhraseText } from "../phrase-text";
import { LineIcon } from "../line-icon";
import { FavoriteControls, HomeFavoritesStatus, favoriteControlId, type FavoriteControl } from "../home-favorites/components";
import { useHomeFavorites } from "../home-favorites/hooks";
import { orderHomeApps, type MoveDirection } from "../home-favorites/model";
import { HomeRecentRuns } from "../home-recent-runs/components";
import { EASE_OUT, MOTION_SLOW_SECONDS } from "../motion-tokens";
import type { Core6FeatureId } from "@minori/contracts";
import "../file-upload/styles.css";
import "../home-favorites/styles.css";

export function meta() {
  return [
    { title: "ホーム | minori" },
    { name: "description", content: "minoriのAI Appホーム" },
  ];
}

export default function Home() {
  const session = useSession();
  const identity = {
    enabled: session.state.kind === "authenticated",
    identityKey: session.state.kind === "authenticated" ? session.state.session.user.id : "",
    onUnauthorized: session.refresh,
  };
  const gardens = useGardens(identity);
  const features = useFeatureAvailability({ ...identity, onConsentRequired: session.refresh });
  const focusAfterRetry = useRef(false);
  const location = useLocation();
  const plainGarden = usePlainGardenChoice(gardens, location);
  const favorites = useHomeFavorites(identity);
  const aiStatus = homeAiStatus(orderHomeApps(AI_APPS, favorites.favorites), features.state, gardens.state);
  const focusAfterReorder = useRef<{ id: Core6FeatureId; control: FavoriteControl } | null>(null);
  const reduceMotion = usePrefersReducedMotion();
  const slideOnReorder = !reduceMotion && favorites.state.kind === "ready";
  const appOrder = aiStatus.apps.map(({ app }) => app.id).join(",");
  const favoritesSaving = favorites.state.kind === "ready" && favorites.state.saving;
  useFocusOnChange(`${favorites.favorites.join(",")}|${String(favoritesSaving)}`, () => {
    const target = focusAfterReorder.current;
    if (!favoritesSaving) focusAfterReorder.current = null;
    return target === null ? null : document.getElementById(favoriteControlId(target.id, target.control));
  });
  const toggleFavorite = (id: Core6FeatureId) => {
    focusAfterReorder.current = { id, control: "toggle" };
    favorites.toggle(id);
  };
  const moveFavorite = (id: Core6FeatureId, direction: MoveDirection) => {
    focusAfterReorder.current = { id, control: direction };
    favorites.move(id, direction);
  };
  useFocusOnChange(features.retrying ? "retrying" : aiStatus.notice?.kind ?? "none", () => {
    if (!focusAfterRetry.current || features.retrying) return null;
    focusAfterRetry.current = false;
    if (aiStatus.notice?.kind === "status_failed") return null;
    return document.getElementById(aiStatus.notice === null ? "apps-title" : "home-ai-notice-title");
  });
  const retryFeatures = () => {
    if (features.retrying) return;
    focusAfterRetry.current = true;
    features.refresh();
  };

  if (session.state.kind !== "authenticated") {
    return <SessionEntry state={session.state} refresh={session.refresh} />;
  }

  return (
    <AppFrame
      active="home"
      user={session.state.session.user}
      gardenState={gardens.state}
      onUserAction={session.recordActivity}
    >
      <section className="home-hero" aria-labelledby="home-title">
        <div>
          <h1 id="home-title"><PhraseText phrases={["おかえり", "なさい。"]} /><span className="home-hero__name">{session.state.session.user.name}</span></h1>
          <p className="home-hero__lead">保育のことばとアイデアを、ひとつずつ育てる場所です。</p>
        </div>
        <div className="home-hero__status" role="status">
          {aiStatus.notice === null ? null : (
            <div className="home-hero__note" data-tone={HOME_AI_NOTICE_TONE[aiStatus.notice.kind]}>
              <strong id="home-ai-notice-title" tabIndex={-1}>{aiStatus.notice.title}</strong>
              <p>{aiStatus.notice.body}</p>
              {aiStatus.notice.kind === "status_failed" ? (
                <button type="button" aria-disabled={features.retrying} onClick={retryFeatures}>{features.retrying ? "確認しています…" : "もう一度確認する"}</button>
              ) : null}
              {aiStatus.notice.links.map(({ label, path }) => <Link key={path} className="home-hero__note-link" to={path}>{label}</Link>)}
            </div>
          )}
        </div>
      </section>

      <GardenSelector
        state={gardens.state}
        onSelect={plainGarden.chooseGarden}
        onRetry={gardens.refresh}
        emptyAction={<GardenApplicationEntry identityKey={session.state.session.user.id} />}
      />

      <div className="home-bento">
        <section className="app-section home-apps" aria-labelledby="apps-title">
          <div className="section-heading">
            <div>
              <h2 id="apps-title" tabIndex={-1}>使いたいサポートを選ぶ</h2>
            </div>
            <span className="section-count">{AI_APPS.length}種類のApp</span>
          </div>
          <HomeFavoritesStatus state={favorites.state} />
          <div className="ai-app-grid">
            {aiStatus.apps.map(({ app, readiness }) => {
              const action = homeAppAction(app, readiness);
              return (
                <motion.div
                  className="ai-app-grid__cell"
                  key={app.id}
                  data-still-on-load="home-apps"
                  layout={slideOnReorder ? "position" : false}
                  layoutDependency={appOrder}
                  transition={{ duration: MOTION_SLOW_SECONDS, ease: EASE_OUT }}
                >
                  <article
                    className={`ai-app-card ai-app-card--${app.id}`}
                    data-ai-app={app.id}
                    data-available={action.kind === "open"}
                  >
                    <div className="ai-app-card__topline">
                      <span className="ai-app-card__mark"><LineIcon name={app.id} /></span>
                      <span className="ai-app-card__status" data-readiness={readiness}>{HOME_APP_READINESS_LABEL[readiness]}</span>
                    </div>
                    <h3>{app.name}</h3>
                    <p>{app.description}</p>
                    {action.kind === "open" ? (
                      <ScreenLink className="ai-app-card__action" to={action.href} transition="open-app">入力画面を開く</ScreenLink>
                    ) : (
                      <button type="button" disabled aria-disabled="true">{action.label}</button>
                    )}
                    <FavoriteControls app={app} favorites={favorites.favorites} state={favorites.state} onToggle={toggleFavorite} onMove={moveFavorite} />
                  </article>
                </motion.div>
              );
            })}
          </div>
        </section>
        <div className="home-side">
          {gardens.state.kind === "ready" ? (
            <HomeRecentRuns
              organizationId={gardens.state.selectedGardenId}
              userId={session.state.session.user.id}
              onUnauthorized={session.refresh}
            />
          ) : null}
          <section className="card home-prep" aria-labelledby="image-prep-title">
            <h2 id="image-prep-title">画像の準備</h2>
            <p className="file-upload-home-lead">{IMAGE_PREP_PURPOSE}</p>
            <ScreenLink className="file-upload-home-link" to="/image-prep" transition="forward">画像を準備する</ScreenLink>
          </section>
        </div>
      </div>
    </AppFrame>
  );
}
