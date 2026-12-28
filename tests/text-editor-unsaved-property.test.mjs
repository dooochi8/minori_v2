import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import fc from "fast-check";

import { fuzzOptions } from "./helpers/fuzz-runs.mjs";
import { MinEvent, findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
document.oninput = null;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { TextClientError } = await import("../apps/client/dist/types/app/text-generation/client.js");
const { PersistentTextEditor } = await import("../apps/client/dist/types/app/shared-form/persistent-editor.js");
const { createTextEditorTarget, textEditorUnsaved } = await import("../apps/client/dist/types/app/shared-form/persistent-editor-model.js");

const BODIES = ["本文", "書き足した本文", "書き直した本文"];
const FAILURES = ["unavailable", "conflict", "consent_required", "invalid"];
const AUTOSAVE_MS = 500;
const operations = fc.array(fc.oneof(
  { weight: 3, arbitrary: fc.record({ kind: fc.constant("type"), body: fc.constantFrom(...BODIES) }) },
  { weight: 3, arbitrary: fc.constant({ kind: "autosave" }) },
  { weight: 2, arbitrary: fc.constant({ kind: "saved" }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("save_failed"), code: fc.constantFrom(...FAILURES) }) },
  { weight: 2, arbitrary: fc.constant({ kind: "reload" }) },
), { minLength: 1, maxLength: 14 });

function draftServer() {
  const scope = { featureId: "mail", organizationId: "garden-1", userId: "user-1" };
  const stored = { id: "draft-1", artifact_id: "artifact-1", organization_id: scope.organizationId, user_id: scope.userId, feature_id: scope.featureId, revision: 1, text: JSON.stringify({ subject: "件名", body: BODIES[0] }) };
  const server = { stored, saving: null };
  server.client = {
    scope,
    createDraft: async () => ({ ...stored }),
    versions: async () => [],
    save: (_document, text, _createVersion, _key, signal) => new Promise((resolve, reject) => {
      if (signal !== undefined) server.saving = { text, resolve, reject };
    }),
  };
  return server;
}

const flush = () => act(async () => { for (let turn = 0; turn < 10; turn += 1) await Promise.resolve(); });

async function followsScreen(t, steps) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const server = draftServer();
  const target = createTextEditorTarget(server.client, "artifact-1");
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const states = [];
  const bodyField = () => findAll(container, (node) => node.tagName === "TEXTAREA")[1];
  const shownBody = () => bodyField().value ?? bodyField().defaultValue;
  const reloadButton = () => findAll(container, (node) => node.tagName === "BUTTON" && node.textContent === "保存内容を再読込")[0];
  const seen = new Set();
  let failed = false;
  try {
    await act(async () => { root.render(createElement(PersistentTextEditor, { target, onChange: (state) => { states.push(state); } })); });
    await flush();
    for (const step of steps) {
      if (step.kind === "type" && !failed) {
        await act(async () => {
          const field = bodyField();
          field.value = step.body;
          field.dispatchEvent(new MinEvent("input", { bubbles: true }));
        });
      } else if (step.kind === "autosave") {
        await act(async () => { t.mock.timers.tick(AUTOSAVE_MS); });
      } else if (step.kind === "saved" && server.saving !== null) {
        server.stored.revision += 1;
        server.stored.text = server.saving.text;
        server.saving.resolve({ ...server.stored });
        server.saving = null;
      } else if (step.kind === "save_failed" && server.saving !== null) {
        server.saving.reject(new TextClientError(step.code));
        server.saving = null;
        failed = true;
      } else if (step.kind === "reload" && failed) {
        await act(async () => { reloadButton().dispatchEvent(new MinEvent("click", { bubbles: true })); });
        failed = false;
      }
      await flush();
      const state = states.at(-1);
      const unsaved = shownBody() !== JSON.parse(server.stored.text).body;
      assert.equal(state.kind, failed ? "unavailable" : "ready");
      assert.equal(textEditorUnsaved(state, target), unsaved, `${state.kind}：画面の本文とサーバーの本文が${unsaved ? "違う" : "同じ"}`);
      seen.add(`${state.kind}:${unsaved}`);
    }
    return seen;
  } finally {
    act(() => { root.unmount(); });
    container.remove();
    t.mock.timers.reset();
  }
}

test("編集・自動保存・保存の失敗・再読込をどう並べても、未保存の判定は画面とサーバーの本文の違いに一致する", async (t) => {
  const seen = new Set();
  const editThenFail = [{ kind: "type", body: BODIES[1] }, { kind: "autosave" }, { kind: "save_failed", code: "unavailable" }];
  await fc.assert(
    fc.asyncProperty(operations, async (steps) => { for (const key of await followsScreen(t, steps)) seen.add(key); }),
    fuzzOptions({ numRuns: 60, examples: [[editThenFail], [[...editThenFail, { kind: "reload" }]], [[{ kind: "type", body: BODIES[1] }, { kind: "autosave" }, { kind: "type", body: BODIES[0] }, { kind: "save_failed", code: "conflict" }]]] }),
  );
  assert.deepEqual([...seen].sort(), ["ready:false", "ready:true", "unavailable:false", "unavailable:true"], "4つの状態をどれも通る");
});
