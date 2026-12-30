import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [styles, invitationStyles, composeStyles] = await Promise.all([
  readFile(new URL("../apps/client/app/styles.css", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/invitations/styles.css", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/compose-screen.css", import.meta.url), "utf8"),
]);

function block(source, selector) {
  return [...source.matchAll(new RegExp(`${selector}\\s*\\{([^}]+)\\}`, "gu"))].map((match) => match[1]).join(" ");
}

test("設定は44px相当、下部ナビは44px下限と列幅内の文字拡大を両立する", () => {
  assert.match(block(styles, "\\.topbar-settings"), /min-width:\s*2\.75rem/u);
  assert.match(block(styles, "\\.topbar-settings"), /min-height:\s*2\.75rem/u);
  assert.match(block(styles, "\\.bottom-navigation a"), /min-width:\s*max\(44px, min\(2\.75rem, 100%\)\)/u);
  assert.match(block(styles, "\\.bottom-navigation a"), /min-height:\s*2\.75rem/u);
  assert.match(block(styles, "\\.bottom-navigation__label"), /overflow-wrap:\s*anywhere/u);
  assert.match(block(styles, "\\.bottom-navigation__label"), /min-height:\s*2\.4375rem/u);
  assert.match(block(styles, "\\.app-shell"), /--bottom-navigation-clearance:\s*calc\(var\(--bottom-navigation-size\)[^;]+safe-area-inset-bottom[^;]*;\s*padding-bottom:\s*var\(--bottom-navigation-clearance\)/u);
  assert.match(block(styles, "\\.bottom-navigation"), /bottom:\s*calc\(var\(--bottom-navigation-gap\) \+ env\(safe-area-inset-bottom\)\)/u);
  assert.match(block(styles, "\\.bottom-navigation"), /min-height:\s*var\(--bottom-navigation-size\)/u);
  assert.match(block(styles, "\\.bottom-navigation"), /grid-auto-columns:\s*minmax\(0, 1fr\)/u);
  assert.match(block(styles, "\\.bottom-navigation"), /grid-auto-flow:\s*column/u);
});

test("見出しと件数は狭幅で折り返す", () => {
  assert.match(block(styles, "\\.section-heading"), /flex-wrap:\s*wrap/u);
  assert.match(block(styles, "\\.section-heading > div"), /overflow-wrap:\s*anywhere/u);
  assert.match(block(styles, "\\.section-count"), /overflow-wrap:\s*anywhere/u);
  assert.match(block(styles, "\\.home-hero h1"), /overflow-wrap:\s*anywhere/u);
  assert.match(block(styles, "\\.settings-heading h1,\\s*\\.session-entry h1"), /overflow-wrap:\s*anywhere/u);
  assert.match(block(styles, "\\.settings-heading h1,\\s*\\.session-entry h1"), /color:\s*var\(--app-heading\)/u);
  assert.match(block(styles, "\\.ai-app-card__topline"), /flex-wrap:\s*wrap/u);
  assert.match(block(styles, "\\.ai-app-card__status"), /overflow-wrap:\s*anywhere/u);
  assert.match(block(invitationStyles, "\\.invitation-card__heading"), /flex-wrap:\s*wrap/u);
  assert.match(block(invitationStyles, "\\.invitation-card__heading > div"), /min-width:\s*0/u);
  assert.match(block(invitationStyles, "\\.invitation-card h1"), /overflow-wrap:\s*anywhere/u);
  assert.match(block(invitationStyles, "\\.invitation-card p,\\s*\\.invitation-card li"), /overflow-wrap:\s*anywhere/u);
});

test("Core6の入力画面で共通の見出し行は狭幅で折り返す", () => {
  assert.match(block(composeStyles, "\\.compose-card__heading,\\s*\\.compose-source__heading"), /flex-wrap:\s*wrap/u);
});
