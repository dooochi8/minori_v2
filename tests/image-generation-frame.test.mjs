import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

import { MinEvent, findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/ignore-css.mjs", import.meta.url));
register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { MemoryRouter } = createRequire(new URL("../apps/client/package.json", import.meta.url))("react-router");
const { SavedImageResult } = await import("../apps/client/dist/types/app/image-generation/components.js");
const { ImageGenerationResultPanel } = await import("../apps/client/dist/types/app/image-generation/result-panel.js");

const RESULT = { kind: "image", reference: "ref-1", fileId: "file-1", contentType: "image/png", width: 1024, height: 1024, byteLength: 10 };

const classes = (node) => (node.getAttribute("class") ?? "").split(" ").filter(Boolean);

async function mount() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(createElement(SavedImageResult, { result: RESULT, label: "ぬりえの生成結果" })); });
  const frame = () => findAll(container, (node) => classes(node).includes("image-generation-frame"))[0] ?? null;
  const image = () => findAll(container, (node) => node.tagName === "IMG")[0] ?? null;
  return {
    frame,
    image,
    text: () => container.textContent,
    async fire(type) { await act(async () => { image().dispatchEvent(new MinEvent(type)); }); },
    async click(name) { await act(async () => { findAll(container, (node) => node.tagName === "BUTTON" && node.textContent === name)[0].dispatchEvent(new MinEvent("click", { bubbles: true })); }); },
    async unmount() { await act(async () => { root.unmount(); }); container.remove(); },
  };
}

const RUN = { runId: "run-1", organizationId: "org-1", userId: "user-1", featureId: "nurie", status: "succeeded", settlementStatus: "settled", result: RESULT, outcome: { kind: "completed", code: null }, artifactIds: [] };

function panel(featureId, state, generating = false) {
  const generation = { state, busy: generating, generating, submittedHere: state.kind === "submitting", runId: state.kind === "ready" ? state.run.runId : null, refresh: () => undefined };
  const container = document.createElement("div");
  return { container, element: createElement(MemoryRouter, null, createElement(ImageGenerationResultPanel, { featureId, organizationId: RUN.organizationId, generation })) };
}

async function render(featureId, state, generating) {
  const { container, element } = panel(featureId, state, generating);
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  const column = container.childNodes[0];
  const kinds = column.childNodes.map((node) => node.tagName === "H2" ? `h2:${node.textContent}` : classes(node)[0] ?? node.tagName);
  await act(async () => { root.unmount(); });
  container.remove();
  return { column, kinds };
}

test("生成中は進み具合の直後に、読み上げない正方形の仮の枠を出す", async () => {
  for (const state of [{ kind: "submitting" }, { kind: "ready", run: { ...RUN, status: "running", settlementStatus: "not_started", result: null, outcome: null }, observing: true }]) {
    const { column, kinds } = await render("nurie", state, true);
    assert.deepEqual(kinds.slice(0, 2), ["generation-progress", "image-generation-frame"], JSON.stringify(kinds));
    const placeholder = column.childNodes[1];
    assert.ok(classes(placeholder).includes("skeleton"));
    assert.equal(placeholder.getAttribute("aria-hidden"), "true");
    assert.equal(placeholder.childNodes.length, 0);
  }
});

test("生成中でなければ仮の枠を出さない", async () => {
  for (const state of [{ kind: "idle" }, { kind: "loading", runId: "run-1", justAccepted: false }, { kind: "failed", refusal: { kind: "rejected", message: "失敗" } }, { kind: "unknown", runId: null }]) {
    const { kinds } = await render("illust", state, false);
    assert.equal(kinds.includes("image-generation-frame") || kinds.includes("generation-progress"), false, JSON.stringify({ state, kinds }));
  }
});

test("完成した画像は、仮の枠と同じ位置に来るよう機能ごとの見出しの直後に出し、精算確認待ちの案内は画像の後に回す", async () => {
  assert.deepEqual((await render("nurie", { kind: "ready", run: RUN, observing: false })).kinds, ["h2:保存したぬりえ", "image-generation-result", "compose-copy"]);
  assert.deepEqual((await render("illust", { kind: "ready", run: { ...RUN, featureId: "illust", settlementStatus: "reconciliation_pending" }, observing: false })).kinds,
    ["h2:保存したイラスト", "image-generation-result", "state-panel", "compose-copy"]);
});

test("画像が出ない終わり方では、保存した画像の見出しを出さない", async () => {
  const { kinds } = await render("nurie", { kind: "ready", run: { ...RUN, status: "failed", settlementStatus: "settled", result: null, outcome: { kind: "failed", code: null } }, observing: false });
  assert.equal(kinds.some((kind) => kind.startsWith("h2:")), false, JSON.stringify(kinds));
});

test("保存画像は読み込みが終わるまで同じ枠に仮の枠を出し、読み込めたら画像に入れ替える", async () => {
  const view = await mount();
  assert.ok(classes(view.frame()).includes("skeleton"));
  assert.equal(view.image().getAttribute("alt"), "ぬりえの生成結果");
  assert.equal(view.image().parentNode, view.frame());
  await view.fire("load");
  assert.deepEqual(classes(view.frame()), ["image-generation-frame"]);
  await view.unmount();
});

test("読み込みに失敗したら仮の枠を消して案内を出し、再読込のたびに読み込めるまで仮の枠に戻す", async () => {
  const view = await mount();
  await view.fire("error");
  assert.equal(view.frame(), null);
  assert.match(view.text(), /保存画像を読み込めませんでした/u);
  await view.click("画像を再読込");
  assert.ok(classes(view.frame()).includes("skeleton"));
  await view.fire("load");
  assert.deepEqual(classes(view.frame()), ["image-generation-frame"]);
  await view.fire("error");
  await view.click("画像を再読込");
  assert.ok(classes(view.frame()).includes("skeleton"), "一度読み込めた後の再読込でも、新しい画像を読み込むまで仮の枠に戻す");
  await view.unmount();
});
