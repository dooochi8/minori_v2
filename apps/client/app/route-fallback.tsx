import { CORE6_MANIFEST } from "@minori/contracts";

import { useThemePreference } from "./app-shell-hooks";
import { AI_APPS } from "./app-shell-model";

const COMING_SOON_FEATURES: ReadonlyMap<string, string> = new Map(
  CORE6_MANIFEST
    .filter((entry) => AI_APPS.some((app) => app.id === entry.featureId && app.href === null))
    .map((entry) => [entry.route, entry.name]),
);

export type UnmatchedPage =
  | { kind: "not_found" }
  | { kind: "coming_soon"; featureName: string };

export function unmatchedPage(pathname: string): UnmatchedPage {
  const featureName = COMING_SOON_FEATURES.get(pathname.replace(/\/+$/u, ""));
  return featureName === undefined
    ? { kind: "not_found" }
    : { kind: "coming_soon", featureName };
}

export function UnmatchedScreen({ page }: { page: UnmatchedPage }) {
  useThemePreference();
  return (
    <main className="session-entry" aria-labelledby="fallback-title">
      <section className="session-entry__card">
        <a className="brand brand--compact" href="/">minori</a>
        {page.kind === "coming_soon" ? (
          <>
            <p className="step-label">COMING SOON</p>
            <h1 id="fallback-title">{page.featureName}は準備中です</h1>
            <p>この機能はまだ利用できません。使えるようになるまで、ホームからほかのサポートを選んでください。</p>
          </>
        ) : (
          <>
            <p className="step-label">NOT FOUND</p>
            <h1 id="fallback-title">ページが見つかりません</h1>
            <p>URLが間違っているか、ページが移動した可能性があります。</p>
          </>
        )}
        <div className="session-entry__actions">
          <a className="primary-link" href="/">ホームへ戻る</a>
        </div>
      </section>
    </main>
  );
}

export function RenderErrorScreen() {
  return (
    <main className="session-entry" aria-labelledby="fallback-title">
      <section className="session-entry__card">
        <a className="brand brand--compact" href="/">minori</a>
        <p className="step-label">ERROR</p>
        <h1 id="fallback-title">問題が発生しました</h1>
        <p>画面を表示できませんでした。再読み込みしても直らないときは、ホームから開き直してください。</p>
        <div className="session-entry__actions">
          <button type="button" className="primary-link" onClick={() => window.location.reload()}>再読み込み</button>
          <a className="secondary-link" href="/">ホームへ戻る</a>
        </div>
      </section>
    </main>
  );
}
