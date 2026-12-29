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
const KEPT_FAILURES = ["conflict", "unknown"];
const FAILURES = ["unavailable", "consent_required", "invalid", ...KEPT_FAILURES];
const AUTOSAVE_MS = 500;
const operations = fc.array(fc.oneof(
  { weight: 3, arbitrary: fc.record({ kind: fc.constant("type"), body: fc.constantFrom(...BODIES) }) },
  { weight: 3, arbitrary: fc.constant({ kind: "autosave" }) },
  { weight: 2, arbitrary: fc.constant({ kind: "saved" }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("save_failed"), code: fc.constantFrom(...FAILURES) }) },
  { weight: 1, arbitrary: fc.constant({ kind: "saved_but_failed" }) },
  { weight: 3, arbitrary: fc.constant({ kind: "reload" }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("settle"), button: fc.constantFrom("この編集で上書き", "破棄") }) },
), { minLength: 1, maxLength: 18 });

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
  const button = (label) => findAll(container, (node) => node.tagName === "BUTTON" && node.textContent === label)[0];
  const press = (label) => act(async () => { button(label).dispatchEvent(new MinEvent("click", { bubbles: true })); });
  const body = () => JSON.parse(server.stored.text).body;
  const commit = () => {
    server.stored.revision += 1;
    server.stored.text = server.saving.text;
  };
  const seen = new Set();
  let failed = false;
  let opened = body();
  let kept = null;
  const failSave = (code) => {
    server.saving.reject(new TextClientError(code));
    server.saving = null;
    failed = true;
    if (KEPT_FAILURES.includes(code) && shownBody() !== opened) kept = shownBody();
  };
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
        commit();
        server.saving.resolve({ ...server.stored });
        server.saving = null;
        opened = body();
      } else if (step.kind === "save_failed" && server.saving !== null) {
        failSave(step.code);
      } else if (step.kind === "saved_but_failed" && server.saving !== null) {
        commit();
        failSave("unknown");
      } else if (step.kind === "reload" && failed) {
        await press("保存内容を再読込");
        failed = false;
        opened = body();
      } else if (step.kind === "settle" && button(step.button) !== undefined && server.saving === null) {
        await press(step.button);
        if (step.button === "この編集で上書き") assert.equal(shownBody(), kept, "上書きすると、残していた編集が本文になる");
        kept = null;
      }
      await flush();
      const state = states.at(-1);
      if (!failed && opened === kept) kept = null;
      const unsaved = shownBody() !== opened || kept !== null;
      assert.equal(state.kind, failed ? "unavailable" : "ready");
      assert.equal(textEditorUnsaved(state, target), unsaved, `${state.kind}：画面の本文「${shownBody()}」、開いた本文「${opened}」、残した編集「${kept}」`);
      assert.equal(button("破棄") !== undefined, !failed && kept !== null && shownBody() !== kept, "画面の本文と違う編集を残しているときだけ、反映するか破棄するかを選べる");
      seen.add(`${state.kind}:${shownBody() !== opened ? "編集中" : "保存済み"}:${kept !== null ? "残した編集あり" : "残した編集なし"}`);
    }
    return seen;
  } finally {
    act(() => { root.unmount(); });
    container.remove();
    t.mock.timers.reset();
  }
}

test("編集・自動保存・保存の失敗・再読込・残した編集の扱いをどう並べても、未保存の判定は「保存していない本文か、残した編集がある」に一致する", async (t) => {
  const seen = new Set();
  const failWith = (code) => [{ kind: "type", body: BODIES[1] }, { kind: "autosave" }, { kind: "save_failed", code }];
  const reload = { kind: "reload" };
  const type = (index) => ({ kind: "type", body: BODIES[index] });
  const autosave = { kind: "autosave" };
  const saved = { kind: "saved" };
  const examples = {
    "再読込の後に編集を残さない失敗": [...failWith("unavailable"), reload],
    "保存の途中で元の本文へ戻してから失敗": [type(1), autosave, type(0), { kind: "save_failed", code: "conflict" }],
    "残した編集とは別の本文を保存してから上書き": [...failWith("conflict"), reload, type(2), autosave, saved, { kind: "settle", button: "この編集で上書き" }],
    "残した編集を破棄": [...failWith("unknown"), reload, { kind: "settle", button: "破棄" }],
    "残した編集と同じ本文を保存してから続きを書く": [...failWith("unknown"), reload, type(1), autosave, saved, type(2)],
    "残した編集と同じ本文を書いて、保存の前に元へ戻す": [...failWith("unknown"), reload, type(1), type(0)],
    "残した編集と同じ本文の保存が、編集を残さない失敗で終わって再読込": [...failWith("unknown"), reload, type(1), autosave, { kind: "save_failed", code: "unavailable" }, reload],
    "失敗と出た保存が届いていて再読込": [type(1), autosave, { kind: "saved_but_failed" }, reload],
    "残した編集があるまま、次の編集の保存も失敗": [...failWith("unknown"), reload, type(2), autosave, type(0), { kind: "save_failed", code: "conflict" }],
  };
  await fc.assert(
    fc.asyncProperty(operations, async (steps) => { for (const key of await followsScreen(t, steps)) seen.add(key); }),
    fuzzOptions({ numRuns: 60, examples: Object.values(examples).map((steps) => [steps]) }),
  );
  const every = ["ready", "unavailable"].flatMap((kind) => ["編集中", "保存済み"].flatMap((text) => ["残した編集あり", "残した編集なし"].map((edit) => `${kind}:${text}:${edit}`)));
  assert.deepEqual([...seen].sort(), every.sort(), "状態の組み合わせをどれも通る");
});
