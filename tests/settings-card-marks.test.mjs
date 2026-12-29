import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { renderSignedInRoute } = await import("./helpers/garden-route.mjs");
const { default: Settings } = await import("../apps/client/dist/types/app/routes/settings.js");

const OWNER_GARDENS = {
  userId: "user-1",
  organizations: [{ id: "garden-1", name: "ひまわり園", slug: "himawari", role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }],
};
const CARD_HEADINGS = ["園の利用状況", "AIのAPIキー", "会話の保持期間", "プロフィール", "表示テーマ", "2段階認証", "利用規約とプライバシー", "ログアウト", "アカウントの削除"];

function settingsCards(container) {
  return findAll(container, (node) => node.tagName === "SECTION" && node.getAttribute("class")?.split(" ").includes("settings-card"));
}

function headingOf(node) {
  return findAll(node, (child) => child.tagName === "H2")[0]?.textContent ?? null;
}

function shownHeadings(container) {
  return settingsCards(container).map(headingOf);
}

test("設定画面のカードは見出しから始まり、飾りの印は表示テーマの3つの絵だけ", async () => {
  const screen = await renderSignedInRoute(Settings, "/settings", OWNER_GARDENS,
    (container) => CARD_HEADINGS.every((heading) => shownHeadings(container).includes(heading)));
  try {
    assert.ok(screen.ready, `設定のカードがそろわない: ${shownHeadings(screen.container).join(" / ")}`);
    const cards = settingsCards(screen.container);
    const leading = cards.map((card) => {
      const first = card.childNodes.find((child) => child.nodeType === 1);
      return { card: headingOf(card), firstHolds: first === undefined ? null : headingOf(first) };
    });
    assert.deepEqual(leading.filter(({ card, firstHolds }) => card !== firstHolds), []);
    const hidden = cards.flatMap((card) => findAll(card, (node) => node.getAttribute("aria-hidden") === "true"))
      .map((node) => node.closest(".theme-option")?.querySelector("input").value ?? "表示テーマの外");
    assert.deepEqual(hidden, ["light", "dark", "system"]);
  } finally {
    screen.unmount();
  }
});
