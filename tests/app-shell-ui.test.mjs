import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [routes, home, settings, login, hooks, styles, model, shell] = await Promise.all([
  readFile(new URL("../apps/client/app/routes.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/home.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/settings.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/login.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/app-shell-hooks.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/styles.css", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/app-shell-model.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/app-shell.tsx", import.meta.url), "utf8"),
]);

test("既存認証routeを維持してホームと設定を分離する", () => {
  for (const path of ["login", "register", "verify-email", "settings"]) {
    assert.match(routes, new RegExp(`route\\("${path}"`, "u"));
  }
  assert.doesNotMatch(home, /from "\.\/login"/u);
  assert.match(home, /useSession/u);
  assert.match(settings, /SignOutButton/u);
});

test("園の管理とAI結果へdesktop/mobile両方から移動できる", () => {
  for (const path of ["members", "runs"]) {
    assert.equal((shell.match(new RegExp(`to="/${path}"`, "gu")) ?? []).length, 2);
    assert.match(shell, new RegExp(`active === "${path}"`, "u"));
  }
  assert.match(shell, /members: "園の管理"/u);
  assert.match(shell, /runs: "AI結果"/u);
  assert.match(styles, /\.bottom-navigation\s*\{[^}]*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/u);
});

test("ログインrouteも認証lifecycleで下書きの切替と失効清掃を先に完了する", () => {
  assert.match(login, /getSharedOfflineDraftLifecycle/u);
  assert.match(login, /activate\(session\.user\.id,\s*ticket\)/u);
  assert.match(login, /clearForLogout\(/u);
  assert.match(login, /captureRequestTicket/u);
  assert.match(login, /response\.status === 401/u);
  assert.match(login, /response\.status === 503/u);
  assert.match(login, /kind: "cleanup_failed"/u);
  assert.match(login, /operationRef/u);
});

test("revoke-allは401だけ下書きを清掃し、503では認証状態を維持する", () => {
  const revokeSource = login.slice(login.indexOf("async function revokeAll"));
  const unauthorized = revokeSource.indexOf("if (response.status === 401)");
  const unavailable = revokeSource.indexOf("if (response.status === 503)");
  const otherFailure = revokeSource.indexOf("if (!response.ok)");
  assert.ok(unauthorized >= 0);
  assert.ok(unavailable > unauthorized);
  assert.ok(otherFailure > unavailable);
  assert.doesNotMatch(
    revokeSource.slice(unavailable, otherFailure),
    /clearLocalDrafts/u,
  );
  assert.match(revokeSource.slice(unauthorized, unavailable), /clearLocalDrafts/u);
});

test("準備中AI Appはdisabled buttonとして描画する", () => {
  assert.match(home, /<button type="button" disabled aria-disabled="true">準備中<\/button>/u);
  assert.doesNotMatch(home, /href=\{app\.href\}/u);
});

test("ブラウザ永続化はテーマ設定だけに限定する", () => {
  assert.match(hooks, /readThemePreference\(\(\) => window\.localStorage\)/u);
  assert.match(hooks, /writeThemePreference\(\(\) => window\.localStorage, theme\)/u);
  assert.doesNotMatch(hooks, /localStorage\.setItem\([^,]+,\s*(?:state|session|user|garden)/u);
});

test("明示操作だけがSession activityを呼び、初期復元には混入しない", () => {
  assert.match(model, /SESSION_ACTIVITY_PATH\s*=\s*["']\/api\/auth\/session\/activity/u);
  assert.match(model, /SESSION_ACTIVITY_INTERVAL_MS\s*=\s*5\s*\*\s*60/u);
  assert.match(hooks, /recordActivity/u);
  assert.match(shell, /SessionActivityLink/u);
  assert.match(home, /onUserAction=\{session\.recordActivity\}/u);
  assert.match(settings, /void session\.recordActivity\(\)/u);
  assert.doesNotMatch(hooks, /restoreSession[\s\S]*SESSION_ACTIVITY_PATH/u);
});

function relativeLuminance(hex) {
  const channels = hex.match(/[0-9a-f]{2}/giu).map((value) => Number.parseInt(value, 16) / 255);
  const linear = channels.map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(foreground, background) {
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function cssColor(block, property) {
  return block.match(new RegExp(`${property}:\\s*(#[0-9a-f]{6})`, "iu"))?.[1];
}

test("アプリシェルのlight/dark文字色は通常文字の4.5:1を満たす", () => {
  const light = styles.match(/\.app-shell,\s*\.session-entry\s*\{(?<block>[^}]+)\}/u)?.groups?.block ?? "";
  const dark = styles.match(/html\[data-theme="dark"\] \.app-shell,[^{]+\{(?<block>[^}]+)\}/u)?.groups?.block ?? "";
  const systemDark = styles.match(/html\[data-theme="system"\] \.app-shell,[^{]+\{(?<block>[^}]+)\}/u)?.groups?.block ?? "";

  for (const [foreground, background] of [
    [cssColor(light, "--app-ink"), cssColor(light, "--app-surface")],
    [cssColor(light, "--app-label"), cssColor(light, "--app-surface")],
    [cssColor(light, "--app-label"), cssColor(light, "--app-bg")],
    [cssColor(light, "--app-on-accent"), cssColor(light, "--app-accent-strong")],
    [cssColor(dark, "--app-ink"), cssColor(dark, "--app-surface")],
    [cssColor(dark, "--app-label"), cssColor(dark, "--app-surface")],
    [cssColor(dark, "--app-label"), cssColor(dark, "--app-bg")],
    [cssColor(dark, "--app-on-accent"), cssColor(dark, "--app-accent-strong")],
    [cssColor(systemDark, "--app-ink"), cssColor(systemDark, "--app-surface")],
    [cssColor(systemDark, "--app-label"), cssColor(systemDark, "--app-bg")],
    [cssColor(systemDark, "--app-on-accent"), cssColor(systemDark, "--app-accent-strong")],
  ]) {
    assert.equal(typeof foreground, "string");
    assert.equal(typeof background, "string");
    assert.ok(contrastRatio(foreground, background) >= 4.5, `${foreground} on ${background}`);
  }

  assert.match(styles, /\.app-shell \.brand,\s*\.session-entry \.brand\s*\{[^}]*color:\s*var\(--app-ink\)/u);
  assert.match(styles, /\.app-shell \.eyebrow,[^}]*\.session-entry \.step-label\s*\{[^}]*color:\s*var\(--app-label\)/u);
  assert.match(styles, /\.session-entry \.primary-link\s*\{[^}]*color:\s*var\(--app-on-accent\)/u);
});

test("Safe Area、狭幅、reduced-motion、hover境界を持つ", () => {
  assert.match(styles, /env\(safe-area-inset-bottom\)/u);
  assert.match(styles, /@media \(max-width: 32rem\)/u);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)/u);
  assert.match(styles, /@media \(hover: hover\) and \(pointer: fine\)/u);
  assert.doesNotMatch(styles, /transition:\s*all/u);
});
