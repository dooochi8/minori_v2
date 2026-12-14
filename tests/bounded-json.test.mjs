import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { sep } from "node:path";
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

const CLIENT_APP = new URL("../apps/client/app/", import.meta.url);

async function clientSources() {
  const entries = await readdir(CLIENT_APP, { recursive: true });
  const paths = entries
    .filter((entry) => /\.tsx?$/u.test(entry) && !entry.endsWith(".d.ts"))
    .map((entry) => entry.split(sep).join("/"))
    .sort();
  return Promise.all(paths.map(async (path) => ({
    path,
    source: await readFile(new URL(path, CLIENT_APP), "utf8"),
  })));
}

const NON_JSON_STREAM_READERS = new Map([
  ["ai-results/model.ts", "AI 実行の SSE を区切りごとに読む"],
  ["app-shell-model.ts", "Session 記録の応答本文を読み捨て、時間切れで取り消す"],
  ["image-generation/components.tsx", "PNG の保存用に本文をバイトのまま読む"],
]);

test("getReader()はbounded-json.tsとJSONでない名前つきの読み取りだけが使う", async () => {
  const users = (await clientSources())
    .filter(({ source }) => source.includes(".getReader("))
    .map(({ path }) => path);
  assert.deepEqual(users, ["bounded-json.ts", ...NON_JSON_STREAM_READERS.keys()].sort());
});

function oversizedResponse(status, onCancel) {
  return new Response(new ReadableStream({
    pull(controller) {
      controller.enqueue(new TextEncoder().encode("{}"));
    },
    cancel(reason) {
      onCancel(reason);
    },
  }), { status, headers: { "content-type": "application/json", "content-length": String(16 * 1024 * 1024) } });
}

test("招待の受け入れはcontent-length超過の本文を取り消す", async () => {
  const { acceptInvitation } = await import("../apps/client/dist/types/app/invitations/accept.js");
  const reasons = [];
  const result = await acceptInvitation(
    async () => oversizedResponse(200, (reason) => reasons.push(reason)),
    "inv-1",
    "token",
    "op-1",
  );
  assert.equal(result.kind, "failed");
  assert.deepEqual(reasons, ["ACCEPT_RESPONSE_TOO_LARGE"]);
});

test("メンバーと招待の一覧はcontent-length超過の本文を取り消す", async () => {
  const { fetchManagement } = await import("../apps/client/dist/types/app/invitations/model.js");
  const reasons = [];
  const result = await fetchManagement(
    async () => oversizedResponse(200, (reason) => reasons.push(reason)),
    "user-1",
    "org-1",
  );
  assert.equal(result.kind, "failed");
  assert.deepEqual(reasons, ["MANAGEMENT_RESPONSE_TOO_LARGE", "MANAGEMENT_RESPONSE_TOO_LARGE"]);
});

test("利用量はcontent-length超過の本文を取り消す", async () => {
  const { fetchOrganizationUsage } = await import("../apps/client/dist/types/app/usage/model.js");
  const reasons = [];
  await assert.rejects(
    () => fetchOrganizationUsage(
      "org-1",
      "user-1",
      new AbortController().signal,
      async () => oversizedResponse(200, (reason) => reasons.push(reason)),
    ),
    (error) => error instanceof Error && error.message === "USAGE_RESPONSE_TOO_LARGE",
  );
  assert.deepEqual(reasons, ["USAGE_RESPONSE_TOO_LARGE"]);
});

test("画像送信の初期化はcontent-length超過の本文を取り消す", async () => {
  const { createPngUpload } = await import("../apps/client/dist/types/app/file-upload/model.js");
  const bytes = new Uint8Array(57);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  bytes.set([0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0], 8);
  const reasons = [];
  const upload = createPngUpload({
    file: new File([bytes], "sample.png", { type: "image/png" }),
    userId: "user-1",
    organizationId: "org-1",
    request: async (path) => path === "/api/v1/organizations"
      ? Response.json({ userId: "user-1", organizations: [{ id: "org-1", name: "合成園", slug: "garden", role: "member" }] })
      : oversizedResponse(201, (reason) => reasons.push(reason)),
  });
  assert.deepEqual(await upload.run(new AbortController().signal), { kind: "failed" });
  assert.deepEqual(reasons, ["INVALID_RESPONSE"]);
});
