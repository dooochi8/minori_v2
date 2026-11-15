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

test("園UIはloading、empty、failed、readyを混同せず、選択を認可根拠にしない", () => {
  assert.match(component, /kind === "loading"/u);
  assert.match(component, /kind === "empty"/u);
  assert.match(component, /kind === "failed"/u);
  assert.match(component, /kind === "ready"/u);
  assert.match(component, /表示上のコンテキスト/u);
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

test("園CSSは既存変数を利用し、reduced-motionと狭幅を持つ", () => {
  assert.match(css, /var\(--app-surface\)/u);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/u);
  assert.match(css, /@media \(max-width: 32rem\)/u);
  assert.doesNotMatch(css, /transition:\s*all/u);
});
