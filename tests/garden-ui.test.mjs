import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [home, component, hooks, css, settings] = await Promise.all([
  readFile(new URL("../apps/client/app/routes/home.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/garden-selector.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/garden-hooks.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/garden.css", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/settings.tsx", import.meta.url), "utf8"),
]);

test("ホームは園の取得状態をAppFrameと選択UIへ渡す", () => {
  assert.match(home, /useGardens/u);
  assert.match(home, /gardenStatus=\{shellGardenStatus\(gardens\.state\)\}/u);
  assert.match(home, /<GardenSelector/u);
  assert.match(home, /onUnauthorized/u);
  for (const route of [home, settings]) {
    assert.match(route, /identityKey:.*session\.state\.session\.user\.id/u);
    assert.match(route, /onUnauthorized: session\.refresh/u);
  }
  assert.match(hooks, /result\.kind === "unauthorized" \|\| result\.kind === "identity_mismatch"/u);
});

test("園UIはloading、empty、failed、readyを混同せず、園の再取得で古い応答に上書きされない", () => {
  assert.match(component, /kind === "loading"/u);
  assert.match(component, /kind === "empty"/u);
  assert.match(component, /kind === "failed"/u);
  assert.match(component, /kind === "ready"/u);
  assert.match(hooks, /createGardenAttemptGuard/u);
  assert.match(hooks, /controllerRef\.current\?\.abort\(\)/u);
  assert.match(hooks, /const previousId =/u);
  assert.match(hooks, /toGardenState\(result, previousId\)/u);
  assert.match(hooks, /identityKey/u);
  assert.match(hooks, /const identity = options\.identityKey;/u);
  assert.match(hooks, /fetchGardens\(fetch, controller\.signal, identity\)/u);
  assert.doesNotMatch(home, /localStorage/u);
  assert.doesNotMatch(component, /email/u);
});

test("利用者向けの説明に、権限確認やサーバー状態といった実装上の説明を出さない", async () => {
  const developerWording = /(?:表示|画面)上のコンテキスト|サーバーで(?:毎回)?(?:再)?(?:確認|検証)|サーバー検証|サーバー未設定|サーバーへ(?:届|渡)|メモリだけに保持|owner・admin限定の共有は/u;
  const screens = await Promise.all([
    "../apps/client/app/garden-selector.tsx",
    "../apps/client/app/routes/members.tsx",
    "../apps/client/app/routes/shared.tsx",
    "../apps/client/app/routes/image-prep.tsx",
    "../apps/client/app/file-upload/components.tsx",
  ].map(async (path) => [path, await readFile(new URL(path, import.meta.url), "utf8")]));
  for (const [path, source] of screens) assert.doesNotMatch(source, developerWording, path);
  assert.doesNotMatch(css, /garden-panel__hint/u);
});

test("園カードとホーム告知に、意味の伝わらない漢字1文字の飾りの印を出さない", async () => {
  const styles = await readFile(new URL("../apps/client/app/styles.css", import.meta.url), "utf8");
  const kanjiMark = /<span[^>]*aria-hidden="true"[^>]*>\p{Script=Han}<\/span>/u;
  assert.doesNotMatch(component, kanjiMark);
  assert.doesNotMatch(home, kanjiMark);
  assert.doesNotMatch(component, /garden-panel__mark/u);
  assert.doesNotMatch(css, /garden-panel__mark/u);
  assert.doesNotMatch(styles, /\.home-hero__note > span/u);
});

test("園CSSは既存変数を利用し、reduced-motionと狭幅を持つ", () => {
  assert.match(css, /var\(--app-surface\)/u);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/u);
  assert.match(css, /@media \(max-width: 32rem\)/u);
  assert.doesNotMatch(css, /transition:\s*all/u);
});
