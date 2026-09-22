import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [routes, home, settings, hooks, styles] = await Promise.all([
  readFile(new URL("../apps/client/app/routes.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/home.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/settings.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/app-shell-hooks.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/styles.css", import.meta.url), "utf8"),
]);

test("既存認証routeを維持してホームと設定を分離する", () => {
  for (const path of ["login", "register", "verify-email", "settings"]) {
    assert.match(routes, new RegExp(`route\\("${path}"`, "u"));
  }
  assert.doesNotMatch(home, /from "\.\/login"/u);
  assert.match(home, /useSession/u);
  assert.match(settings, /SignOutButton/u);
});

test("準備中AI Appはdisabled buttonとして描画する", () => {
  assert.match(home, /<button type="button" disabled aria-disabled="true">準備中<\/button>/u);
  assert.doesNotMatch(home, /href=\{app\.href\}/u);
});

test("ブラウザ永続化はテーマ設定だけに限定する", () => {
  assert.match(hooks, /writeThemePreference\(window\.localStorage, theme\)/u);
  assert.doesNotMatch(hooks, /localStorage\.setItem\([^,]+,\s*(?:state|session|user|garden)/u);
});

test("Safe Area、狭幅、reduced-motion、hover境界を持つ", () => {
  assert.match(styles, /env\(safe-area-inset-bottom\)/u);
  assert.match(styles, /@media \(max-width: 32rem\)/u);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)/u);
  assert.match(styles, /@media \(hover: hover\) and \(pointer: fine\)/u);
  assert.doesNotMatch(styles, /transition:\s*all/u);
});
