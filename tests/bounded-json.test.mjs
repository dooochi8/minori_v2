import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { readBoundedJson } from "../apps/client/app/bounded-json.ts";

const limits = {
  maxBytes: 4,
  tooLargeError: "TOO_LARGE",
  missingBodyError: "MISSING",
};

function responseFrom(chunks, { contentLength, onCancel } = {}) {
  let index = 0;
  return {
    headers: {
      get(name) {
        return name === "content-length" ? contentLength ?? null : null;
      },
    },
    body: {
      getReader() {
        return {
          async read() {
            if (index >= chunks.length) return { done: true, value: undefined };
            const value = chunks[index];
            index += 1;
            return { done: false, value };
          },
          async cancel(reason) {
            onCancel?.(reason);
          },
          releaseLock() {},
        };
      },
    },
  };
}

test("上限内のUTF-8 JSONを返す", async () => {
  const value = await readBoundedJson(
    responseFrom([new TextEncoder().encode('{"ok":true}')]),
    { ...limits, maxBytes: 32 },
  );
  assert.deepEqual(value, { ok: true });
});

test("content-lengthが上限を超えると本文を読まずに閉じ、指定エラーを投げる", async () => {
  let read = false;
  let cancelReason = null;
  await assert.rejects(
    () => readBoundedJson({
      headers: { get: () => "5" },
      body: {
        getReader() {
          read = true;
          throw new Error("read");
        },
        async cancel(reason) {
          cancelReason = reason;
        },
      },
    }, limits),
    (error) => error instanceof Error && error.message === "TOO_LARGE",
  );
  assert.equal(read, false);
  assert.equal(cancelReason, "TOO_LARGE");
});

test("content-lengthが上限と同じなら読み、本文が上限を超えたらcancelする", async () => {
  const parsed = await readBoundedJson(
    responseFrom([new TextEncoder().encode("{}")], { contentLength: "2" }),
    { ...limits, maxBytes: 2 },
  );
  assert.deepEqual(parsed, {});

  let reason;
  await assert.rejects(
    () => readBoundedJson(
      responseFrom(
        [new Uint8Array([1, 2]), new Uint8Array([3])],
        { contentLength: "2", onCancel: (value) => { reason = value; } },
      ),
      { ...limits, maxBytes: 2 },
    ),
    (error) => error instanceof Error && error.message === "TOO_LARGE",
  );
  assert.equal(reason, "TOO_LARGE");
});

test("cancelの失敗は上限エラーを置き換えない", async () => {
  await assert.rejects(
    () => readBoundedJson(responseFrom([new Uint8Array(5)], {
      onCancel() {
        throw new Error("cancel failed");
      },
    }), limits),
    (error) => error instanceof Error && error.message === "TOO_LARGE",
  );
});

test("本文が無い応答は指定の欠落エラーを投げる", async () => {
  await assert.rejects(
    () => readBoundedJson({ headers: { get: () => null }, body: null }, limits),
    (error) => error instanceof Error && error.message === "MISSING",
  );
});

test("数値でないcontent-lengthは無視する", async () => {
  const value = await readBoundedJson(
    responseFrom([new TextEncoder().encode("{}")], { contentLength: "nope" }),
    limits,
  );
  assert.deepEqual(value, {});
});

test("不正なUTF-8とJSONは上限エラーにしない", async () => {
  await assert.rejects(
    () => readBoundedJson(responseFrom([new Uint8Array([0xff])], { contentLength: "1" }), {
      ...limits,
      maxBytes: 8,
    }),
    (error) => error instanceof TypeError,
  );
  await assert.rejects(
    () => readBoundedJson(responseFrom([new TextEncoder().encode("nope")]), {
      ...limits,
      maxBytes: 8,
    }),
    (error) => error instanceof SyntaxError,
  );
});

test("園とAI結果は共有読み取りを呼び、ローカル定義を持たない", async () => {
  const [garden, ai] = await Promise.all([
    readFile(new URL("../apps/client/app/garden-model.ts", import.meta.url), "utf8"),
    readFile(new URL("../apps/client/app/ai-results/model.ts", import.meta.url), "utf8"),
  ]);
  assert.match(garden, /from "\.\/bounded-json\.js"/u);
  assert.match(ai, /from "\.\.\/bounded-json\.js"/u);
  assert.match(garden, /maxBytes: GARDEN_RESPONSE_MAX_BYTES/u);
  assert.match(garden, /tooLargeError: "GARDEN_RESPONSE_TOO_LARGE"/u);
  assert.match(garden, /missingBodyError: "GARDEN_RESPONSE_BODY_MISSING"/u);
  assert.match(ai, /tooLargeError: "AI_RUN_RESPONSE_TOO_LARGE"/u);
  assert.match(ai, /missingBodyError: "AI_RUN_RESPONSE_BODY_MISSING"/u);
  assert.match(ai, /maxBytes: AI_RUN_RESPONSE_MAX_BYTES/u);
  assert.doesNotMatch(garden, /function readBoundedJson/u);
  assert.doesNotMatch(ai, /function readBoundedJson/u);
});
