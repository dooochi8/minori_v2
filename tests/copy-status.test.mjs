import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "node:module";
import test from "node:test";

import { jellyIcon, movedFrames } from "./helpers/jelly-motion.mjs";
import { MinEvent, findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const reactRouterPackage = new URL("../apps/client/node_modules/react-router/package.json", import.meta.url);
const reactRouterEntry = JSON.parse(await readFile(reactRouterPackage, "utf8")).exports["."].node["module-sync"];
const { MemoryRouter } = await import(new URL(reactRouterEntry, reactRouterPackage).href);
const { ComposeCopyStatus } = await import("../apps/client/dist/types/app/compose-copy-status.js");
const { VersionSharePanel } = await import("../apps/client/dist/types/app/shared-form/version-panel.js");
const { SharedArtifactDetail } = await import("../apps/client/dist/types/app/shared-artifacts/components.js");

const PASSING = "passing-status";

async function mount(element) {
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(element));
  return { container, render: (next) => act(async () => root.render(next)), unmount: () => act(async () => root.unmount()) };
}

function statusOf(container) {
  const [status] = findAll(container, (node) => node.getAttribute("role") === "status");
  return status;
}

function passes(status) {
  return findAll(status, (node) => node.getAttribute("class") === PASSING).length === 1;
}

function buttonNamed(container, text) {
  const [button] = findAll(container, (node) => node.tagName === "BUTTON" && node.textContent.startsWith(text));
  assert.ok(button, `ボタン「${text}」がない`);
  return button;
}

async function withClipboard(writeText, run) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { ...globalThis.navigator, clipboard: { writeText } } });
  try {
    await run();
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else delete globalThis.navigator;
  }
}

async function copyMoves(button) {
  await clickAndSettle(button);
  return movedFrames(jellyIcon(button.querySelector(".copy-label__done")), () => {}) > 20;
}

async function clickAndSettle(button) {
  await act(async () => { button.dispatchEvent(new MinEvent("click", { bubbles: true })); });
  await act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
}

test("作成画面のコピーの結果は、まだ押していなければ出さず、成功だけを上から入るお知らせにし、失敗はそのまま残す", async () => {
  const message = (state) => (state.kind === "success" ? "本文をコピーしました。" : "コピーできませんでした。");
  const view = await mount(createElement(ComposeCopyStatus, { state: null, message }));
  assert.equal(statusOf(view.container), undefined, "押す前にお知らせの場所を出した");
  await view.render(createElement(ComposeCopyStatus, { state: { field: "body", kind: "success" }, message }));
  const copied = statusOf(view.container);
  assert.equal(copied.getAttribute("aria-live"), "polite");
  assert.equal(copied.textContent, "本文をコピーしました。");
  assert.ok(passes(copied), "成功のお知らせが上から入らない");
  await view.render(createElement(ComposeCopyStatus, { state: { field: "body", kind: "failed" }, message }));
  const failed = statusOf(view.container);
  assert.equal(failed.textContent, "コピーできませんでした。");
  assert.ok(!passes(failed), "失敗のお知らせまで消える");
  await view.unmount();
});

test("共通フォームの下書きのコピーは、成功を上から入るお知らせにし、失敗の案内は消さない", async () => {
  const document = { originals: ["下書き"], current: "下書き", currentSource: "generated", revision: 1, versions: [], nextVersionId: 1 };
  const props = { document, disabled: false, canRegenerate: true, snapshot: null, shareError: null, onEdit: () => undefined, onSave: () => undefined, onRestore: () => undefined, onShare: () => undefined, onRegenerate: () => undefined };
  for (const [name, writeText, text, passing] of [
    ["成功", async () => undefined, "コピーしました", true],
    ["失敗", async () => { throw new Error("denied"); }, "コピーできませんでした。下書きの文を選んでコピーしてください。", false],
  ]) {
    await withClipboard(writeText, async () => {
      const view = await mount(createElement(VersionSharePanel, props));
      assert.equal(findAll(view.container, (node) => node.getAttribute("role") === "status" && node.textContent.includes("コピー")).length, 0, `${name}: 押す前にコピーの結果を出した`);
      await clickAndSettle(buttonNamed(view.container, "コピー"));
      const [status] = findAll(view.container, (node) => node.tagName === "P" && node.getAttribute("role") === "status");
      assert.equal(status?.textContent, text, name);
      assert.equal(passes(status), passing, `${name}: お知らせの出入りが違う`);
      const repeated = buttonNamed(view.container, "コピー");
      for (const turn of [2, 3]) assert.equal(await copyMoves(repeated), passing, `${name}: ${turn}回目のコピーの絵の動き`);
      await view.unmount();
    });
  }
});

test("共有されたお便りの全体のコピーは、保育者向けの「出す前に確かめること」を除き、ボタンの名前も「すべて」にしない", async () => {
  const share = {
    id: "share-1", organization_id: "garden-a", feature_id: "otayori", visibility: "organization", status: "active",
    content: JSON.stringify({ title: "遠足のお知らせ", body: "遠足に行きます。", event_details: "", checks: "日時が入力にありません。" }), file_ids: [], author_display: { kind: "active", name: "山田" }, viewer_is_author: false,
    created_at: "2026-12-01T03:00:00.000Z", retention_expires_at: "2027-12-01T03:00:00.000Z",
  };
  const writes = [];
  await withClipboard(async (text) => { writes.push(text); }, async () => {
    const view = await mount(createElement(MemoryRouter, null, createElement(SharedArtifactDetail, { share, revoking: false, revokeError: null, onRevoke: () => undefined })));
    const names = findAll(view.container, (node) => node.tagName === "BUTTON").map((node) => node.textContent.replace("コピーしました", ""));
    assert.deepEqual(names, ["題名をコピー", "本文をコピー", "出す前に確かめることをコピー", "お便りをコピー"]);
    await clickAndSettle(buttonNamed(view.container, "お便りをコピー"));
    await clickAndSettle(buttonNamed(view.container, "出す前に確かめることをコピー"));
    assert.deepEqual(writes, ["遠足のお知らせ\n\n遠足に行きます。", "日時が入力にありません。"]);
    await view.unmount();
  });
});

test("共有された内容のコピーは、成功を上から入るお知らせにし、失敗の案内は消さない", async () => {
  const share = {
    id: "share-1", organization_id: "garden-a", feature_id: "mail", visibility: "organization", status: "active",
    content: JSON.stringify({ subject: "園庭開放の中止について", body: "本日は中止です。" }), file_ids: [], author_display: { kind: "active", name: "山田" }, viewer_is_author: false,
    created_at: "2026-12-01T03:00:00.000Z", retention_expires_at: "2027-12-01T03:00:00.000Z",
  };
  for (const [name, writeText, text, passing] of [
    ["成功", async () => undefined, "件名をコピーしました。", true],
    ["失敗", async () => { throw new Error("denied"); }, "コピーできませんでした。本文を選択してコピーしてください。", false],
  ]) {
    await withClipboard(writeText, async () => {
      const view = await mount(createElement(MemoryRouter, null, createElement(SharedArtifactDetail, { share, revoking: false, revokeError: null, onRevoke: () => undefined })));
      const [status] = findAll(view.container, (node) => node.getAttribute("class") === "shared-artifacts-copy__status");
      assert.equal(status.textContent, "", `${name}: 押す前にコピーの結果を出した`);
      await clickAndSettle(buttonNamed(view.container, "件名をコピー"));
      assert.equal(status.textContent, text, name);
      assert.equal(passes(status), passing, `${name}: お知らせの出入りが違う`);
      const repeated = buttonNamed(view.container, "件名をコピー");
      for (const turn of [2, 3]) assert.equal(await copyMoves(repeated), passing, `${name}: ${turn}回目のコピーの絵の動き`);
      await view.unmount();
    });
  }
});
