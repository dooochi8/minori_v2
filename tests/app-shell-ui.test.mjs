import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [routes, home, settings, login, hooks, styles, model, shell, imagePrepRoute, imagePrepPurpose] = await Promise.all([
  readFile(new URL("../apps/client/app/routes.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/home.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/settings.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/login.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/app-shell-hooks.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/styles.css", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/app-shell-model.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/app-shell.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/image-prep.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/file-upload/purpose.ts", import.meta.url), "utf8"),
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
  assert.match(styles, /\.bottom-navigation\s*\{[^}]*grid-template-columns: repeat\(5, minmax\(0, 1fr\)\)/u);
});

test("ログイン済みの/loginはホームへ進むリンクを主操作にし、ログアウトは副ボタンにする", () => {
  const panel = login.slice(login.indexOf('<div className="session-panel">'), login.indexOf('<form className="revoke-form"'));
  const home = panel.indexOf('<a className="primary-link session-home-link" href="/">ホームへ進む</a>');
  const signOut = panel.indexOf('<button className="secondary-button" type="button" onClick={signOut}');
  assert.ok(home >= 0);
  assert.ok(signOut > home);
});

test("先行activateのstale_ticketはログイン欄を塞ぐLOCAL CLEANUPにしない", () => {
  assert.match(login, /deviceDraftCleanupPresentation/u);
  assert.match(hooks, /deviceDraftCleanupPresentation/u);
  assert.match(login, /showSignInForm/u);
  assert.match(hooks, /kind: "signed_out"/u);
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

test("ホームの画像準備の導線は、見出しと用途の説明を持つ区画に置く", () => {
  const section = home.match(/<section[^>]*aria-labelledby="image-prep-title"[^>]*>[\s\S]*?<\/section>/u);
  assert.ok(section, "画像準備の区画がない");
  assert.match(section[0], /<h2 id="image-prep-title">画像の準備<\/h2>/u);
  assert.match(section[0], /\{IMAGE_PREP_PURPOSE\}/u);
  assert.match(imagePrepPurpose, /minori AI（準備中）で使う予定/u);
  assert.match(imagePrepPurpose, /30日保存/u);
  assert.match(imagePrepPurpose, /いまはどのAI Appにも渡しません/u);
  assert.match(imagePrepRoute, /\{IMAGE_PREP_PURPOSE\}/u);
  assert.match(section[0], /to="\/image-prep"[^>]*>画像を準備する</u);
  assert.equal(home.match(/to="\/image-prep"/gu)?.length, 1);
});

test("ホームのAI Appカードはカタログのhrefだけを描き、準備中はdisabled buttonのままにする", () => {
  assert.match(home, /to=\{app\.href\}/u);
  assert.match(home, /入力画面を開く/u);
  assert.match(home, /<button type="button" disabled aria-disabled="true">準備中<\/button>/u);
  assert.doesNotMatch(home, /app\.id ===/u);
  assert.doesNotMatch(home, /\/ai\/unlimited/u);
  assert.match(routes, /route\("image-prep", "routes\/image-prep\.tsx"\)/u);
  assert.match(routes, /route\("ai\/mail", "routes\/mail\.tsx"\)/u);
  assert.match(routes, /route\("ai\/seisaku", "routes\/seisaku\.tsx"\)/u);
  assert.match(routes, /route\("ai\/nurie", "routes\/nurie\.tsx"\)/u);
  assert.match(routes, /route\("ai\/illust", "routes\/illust\.tsx"\)/u);
  assert.match(routes, /route\("ai\/youroku", "routes\/youroku\.tsx"\)/u);
  for (const path of ["ai/unlimited"]) {
    assert.doesNotMatch(routes, new RegExp(`route\\("${path}"`, "u"));
  }
});

test("ブラウザ永続化はテーマ設定だけに限定する", () => {
  assert.match(hooks, /createThemeStore\(\(\) => window\.localStorage\)/u);
  const store = model.slice(model.indexOf("export function createThemeStore"));
  assert.match(store, /readThemePreference\(getStorage\)/u);
  assert.match(store, /writeThemePreference\(getStorage, theme\)/u);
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

function cssColor(block, property, visited = new Set()) {
  assert.ok(!visited.has(property), `cyclic token ${property}`);
  visited.add(property);
  const value = [...block.matchAll(new RegExp(`${property}:\\s*([^;]+);`, "gu"))].at(-1)?.[1];
  const alias = value?.match(/^var\((--[\w-]+)\)$/u)?.[1];
  if (alias) return cssColor(block, alias, visited);
  assert.match(value ?? "", /^#[0-9a-f]{6}$/iu, property);
  return value;
}

test("アプリシェルのlight/dark文字色は通常文字の4.5:1を満たす", () => {
  const light = styles.match(/^:root\s*\{(?<block>[^}]+)\}/u)?.groups?.block ?? "";
  const darkOverrides = styles.match(/html\[data-theme="dark"\]\s*\{(?<block>[^}]+)\}/u)?.groups?.block ?? "";
  const systemOverrides = styles.match(/html\[data-theme="system"\]\s*\{(?<block>[^}]+)\}/u)?.groups?.block ?? "";
  assert.ok(darkOverrides.length > 0);
  assert.equal(systemOverrides.replace(/\s/gu, ""), darkOverrides.replace(/\s/gu, ""));
  const dark = `${light}\n${darkOverrides}`;
  const systemDark = `${light}\n${systemOverrides}`;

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

  for (const theme of [light, dark, systemDark]) {
    for (const foreground of ["--app-ink", "--app-heading", "--app-muted", "--app-label", "--app-link"]) {
      for (const background of ["--app-bg", "--app-surface", "--app-surface-soft", "--app-highlight"]) {
        assert.ok(contrastRatio(cssColor(theme, foreground), cssColor(theme, background)) >= 4.5, `${foreground} on ${background}`);
      }
    }
    for (const fill of ["--primary-main", "--primary-light", "--primary-dark", "--status-error", "--status-success", "--status-warning", "--app-danger-hover", "--app-danger-active"]) {
      assert.ok(contrastRatio(cssColor(theme, "--app-on-accent"), cssColor(theme, fill)) >= 4.5, `CTA/status on ${fill}`);
    }
    for (const [foreground, background] of [
      ["--app-success-ink", "--app-success-bg"], ["--app-error-ink", "--app-error-bg"],
    ]) {
      assert.ok(contrastRatio(cssColor(theme, foreground), cssColor(theme, background)) >= 4.5);
    }
    assert.ok(contrastRatio(cssColor(theme, "--app-control-line"), cssColor(theme, "--app-surface")) >= 3);
    assert.ok(contrastRatio(cssColor(theme, "--app-control-line"), cssColor(theme, "--app-bg")) >= 3);
    for (const background of ["--app-bg", "--app-surface", "--app-surface-soft"]) {
      assert.ok(contrastRatio(cssColor(theme, "--app-focus"), cssColor(theme, background)) >= 3);
    }
  }

  assert.match(styles, /\.app-shell \.brand,\s*\.session-entry \.brand\s*\{[^}]*color:\s*var\(--app-heading\)/u);
  assert.match(styles, /\.app-shell \.eyebrow,[^}]*\.session-entry \.step-label\s*\{[^}]*color:\s*var\(--app-label\)/u);
  assert.match(styles, /\.session-entry \.primary-link\s*\{[^}]*color:\s*var\(--app-on-accent\)/u);
});

test("テーマ選択と副導線に操作部の境界色を使い、危険操作はhoverとactiveもcoral系を保つ", () => {
  assert.match(styles, /\.theme-option span\s*\{[^}]*border:\s*1px solid var\(--app-control-line\)/u);
  assert.match(styles, /\.session-entry \.secondary-link\s*\{[^}]*border:\s*1px solid var\(--app-focus\)/u);
  assert.match(styles, /\.danger-button\s*\{[^}]*background:\s*var\(--status-error\)/u);
  assert.match(styles, /\.danger-button:hover:not\(:disabled\)\s*\{[^}]*background:\s*var\(--app-danger-hover\)/u);
  assert.match(styles, /\.danger-button:active:not\(:disabled\)\s*\{[^}]*background:\s*var\(--app-danger-active\)/u);
});

test("Safe Area、狭幅、reduced-motion、hover境界を持つ", () => {
  assert.match(styles, /env\(safe-area-inset-bottom\)/u);
  assert.match(styles, /@media \(max-width: 32rem\)/u);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)/u);
  assert.match(styles, /@media \(hover: hover\) and \(pointer: fine\)/u);
  assert.doesNotMatch(styles, /transition:\s*all/u);
});
