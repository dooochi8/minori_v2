import { CORE6_MANIFEST } from "@minori/contracts";

import { AI_APPS } from "./app-shell-model";
import { PhraseText } from "./phrase-text";

const COMING_SOON_IDS = new Set(AI_APPS.filter((app) => app.href === null).map((app) => app.id));

const COMING_SOON_FEATURES: ReadonlyMap<string, string> = new Map(
  CORE6_MANIFEST
    .filter((entry) => COMING_SOON_IDS.has(entry.featureId))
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

export function unmatchedPageHeadingPhrases(page: UnmatchedPage): readonly string[] {
  return page.kind === "coming_soon" ? [`${page.featureName}は`, "準備中です"] : ["ページが", "見つかりません"];
}

export function unmatchedPageHeading(page: UnmatchedPage): string {
  return unmatchedPageHeadingPhrases(page).join("");
}

export function UnmatchedScreen({ page }: { page: UnmatchedPage }) {
  return (
    <main className="session-entry" aria-labelledby="fallback-title">
      <section className="session-entry__card">
        <a className="brand brand--compact" href="/">minori</a>
        <p className="step-label">{page.kind === "coming_soon" ? "COMING SOON" : "NOT FOUND"}</p>
        <h1 id="fallback-title"><PhraseText phrases={unmatchedPageHeadingPhrases(page)} /></h1>
        <p>
          {page.kind === "coming_soon"
            ? "この機能はまだ利用できません。使えるようになるまで、ホームからほかのサポートを選んでください。"
            : "URLが間違っているか、ページが移動した可能性があります。"}
        </p>
        <div className="session-entry__actions">
          <a className="primary-link" href="/">ホームへ戻る</a>
        </div>
      </section>
    </main>
  );
}
