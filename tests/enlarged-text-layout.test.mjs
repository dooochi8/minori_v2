import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [styles, shell, invitationStyles, mailStyles, seisakuStyles, illustStyles, yourokuStyles] = await Promise.all([
  readFile(new URL("../apps/client/app/styles.css", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/app-shell.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/invitations/styles.css", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/mail-compose/styles.css", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/seisaku-compose/styles.css", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/illust-compose/styles.css", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/youroku-compose/styles.css", import.meta.url), "utf8"),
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
  assert.match(block(styles, "\\.app-shell"), /padding-bottom:\s*calc\(var\(--bottom-navigation-size\)[^;]+safe-area-inset-bottom/u);
  assert.match(block(styles, "\\.bottom-navigation"), /min-height:\s*calc\(var\(--bottom-navigation-size\)[^;]+safe-area-inset-bottom/u);
  assert.match(block(styles, "\\.bottom-navigation"), /grid-auto-columns:\s*minmax\(0, 1fr\)/u);
  assert.match(block(styles, "\\.bottom-navigation"), /grid-auto-flow:\s*column/u);
  assert.match(shell, /bottom-navigation__label">ホーム/u);
  assert.match(shell, /bottom-navigation__label">園の管理/u);
  assert.match(shell, /bottom-navigation__label">AI結果/u);
  assert.match(shell, /bottom-navigation__label">園の共有/u);
  assert.match(shell, /bottom-navigation__label">設定/u);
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
});

test("Core6の入力4画面の見出し行は狭幅で折り返す", () => {
  assert.match(block(mailStyles, "\\.mail-compose-card__heading,\\s*\\.mail-compose-source__heading"), /flex-wrap:\s*wrap/u);
  assert.match(block(seisakuStyles, "\\.seisaku-compose-card__heading,\\s*\\.seisaku-compose-source__heading"), /flex-wrap:\s*wrap/u);
  assert.match(block(illustStyles, "\\.illust-compose-card__heading,\\s*\\.illust-compose-source__heading"), /flex-wrap:\s*wrap/u);
  assert.match(block(yourokuStyles, "\\.youroku-compose-card__heading,\\s*\\.youroku-compose-source__heading"), /flex-wrap:\s*wrap/u);
});
