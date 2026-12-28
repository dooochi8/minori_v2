import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { sep } from "node:path";
import test from "node:test";

import { USAGE_RESPONSE_MAX_BYTES } from "../packages/contracts/dist/usage.js";
import { readBoundedJson } from "../apps/client/app/bounded-json.ts";
import { restoreSession, SESSION_RESPONSE_MAX_BYTES } from "../apps/client/dist/types/app/app-shell-model.js";
import {
  agreeToCurrentDocuments,
  CONSENT_LIST_RESPONSE_MAX_BYTES,
  CONSENT_RECORD_RESPONSE_MAX_BYTES,
  fetchConsents,
  withdrawConsentRecord,
} from "../apps/client/dist/types/app/consent/model.js";
import { createPngUpload, UPLOAD_RESPONSE_MAX_BYTES } from "../apps/client/dist/types/app/file-upload/model.js";
import { ACCEPT_RESPONSE_MAX_BYTES, acceptInvitation } from "../apps/client/dist/types/app/invitations/accept.js";
import { fetchManagement, MANAGEMENT_RESPONSE_MAX_BYTES } from "../apps/client/dist/types/app/invitations/model.js";
import { fetchOrganizationUsage } from "../apps/client/dist/types/app/usage/model.js";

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
  ["file-upload/png-shape.ts", "選んだ PNG の IDAT を展開し、宣言の長さを超えたら読むのをやめる"],
  ["image-generation/components.tsx", "PNG の保存用に本文をバイトのまま読む"],
]);

test("getReaderはbounded-json.tsとJSONでない名前つきの読み取りで1回ずつだけ使う", async () => {
  const uses = (await clientSources())
    .map(({ path, source }) => [path, source.match(/\bgetReader\b/gu)?.length ?? 0])
    .filter(([, count]) => count > 0);
  const expected = ["bounded-json.ts", ...NON_JSON_STREAM_READERS.keys()].sort().map((path) => [path, 1]);
  assert.deepEqual(uses, expected);
});

function declaredOversizedBodies() {
  const bodies = [];
  return {
    bodies,
    respond(status, declaredBytes) {
      const body = { pulls: 0, cancels: 0 };
      bodies.push(body);
      return new Response(new ReadableStream({
        pull(controller) {
          body.pulls += 1;
          controller.enqueue(new TextEncoder().encode("{}"));
          controller.close();
        },
        cancel() {
          body.cancels += 1;
        },
      }, { highWaterMark: 0 }), {
        status,
        headers: { "content-type": "application/json", "content-length": String(declaredBytes + 1) },
      });
    },
  };
}

function assertCancelledUnread(bodies) {
  assert.ok(bodies.length > 0);
  assert.deepEqual(bodies.map(({ pulls, cancels }) => ({ pulls, cancels })), bodies.map(() => ({ pulls: 0, cancels: 1 })));
}

test("招待の受け入れはcontent-lengthが上限を1バイト超えたら本文を読まずに取り消す", async () => {
  const { bodies, respond } = declaredOversizedBodies();
  const result = await acceptInvitation(async () => respond(200, ACCEPT_RESPONSE_MAX_BYTES), "inv-1", "token", "op-1");
  assert.equal(result.kind, "failed");
  assertCancelledUnread(bodies);
});

test("メンバーと招待の一覧はcontent-lengthが上限を1バイト超えたら本文を読まずに取り消す", async () => {
  const { bodies, respond } = declaredOversizedBodies();
  const result = await fetchManagement(async () => respond(200, MANAGEMENT_RESPONSE_MAX_BYTES), "user-1", "org-1");
  assert.equal(result.kind, "failed");
  assertCancelledUnread(bodies);
});

test("利用量はcontent-lengthが上限を1バイト超えたら本文を読まずに取り消す", async () => {
  const { bodies, respond } = declaredOversizedBodies();
  await assert.rejects(() => fetchOrganizationUsage(
    "org-1",
    "user-1",
    new AbortController().signal,
    async () => respond(200, USAGE_RESPONSE_MAX_BYTES),
  ));
  assertCancelledUnread(bodies);
});

test("画像送信の初期化はcontent-lengthが上限を1バイト超えたら本文を読まずに取り消す", async () => {
  const { bodies, respond } = declaredOversizedBodies();
  const bytes = new Uint8Array(57);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  bytes.set([0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0], 8);
  const upload = createPngUpload({
    file: new File([bytes], "sample.png", { type: "image/png" }),
    userId: "user-1",
    organizationId: "org-1",
    request: async (path) => path === "/api/v1/organizations"
      ? Response.json({ userId: "user-1", organizations: [{ id: "org-1", name: "合成園", slug: "garden", role: "member", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }] })
      : respond(201, UPLOAD_RESPONSE_MAX_BYTES),
  });
  assert.deepEqual(await upload.run(new AbortController().signal), { kind: "failed" });
  assertCancelledUnread(bodies);
});

test("Session確認はcontent-lengthが上限を1バイト超えたら本文を読まずに取り消し、失敗にする", async () => {
  const { bodies, respond } = declaredOversizedBodies();
  for (const status of [200, 403]) {
    const state = await restoreSession(async () => respond(status, SESSION_RESPONSE_MAX_BYTES));
    assert.equal(state.kind, "error");
  }
  assertCancelledUnread(bodies);
});

test("同意の一覧・記録・撤回はcontent-lengthが上限を1バイト超えたら本文を読まずに取り消す", async () => {
  const { bodies, respond } = declaredOversizedBodies();
  await assert.rejects(() => fetchConsents(
    new AbortController().signal,
    async () => respond(200, CONSENT_LIST_RESPONSE_MAX_BYTES),
  ));
  await assert.rejects(() => agreeToCurrentDocuments(async () => respond(201, CONSENT_RECORD_RESPONSE_MAX_BYTES)));
  assert.equal(await agreeToCurrentDocuments(async () => respond(409, CONSENT_RECORD_RESPONSE_MAX_BYTES)), "failed");
  await assert.rejects(() => withdrawConsentRecord("consent-1", async () => respond(200, CONSENT_RECORD_RESPONSE_MAX_BYTES)));
  assertCancelledUnread(bodies);
});

test("Session確認はcontent-lengthのない本文でも上限を超えた時点で取り消し、上限内の最大の応答は認証済みにする", async () => {
  let cancels = 0;
  const oversized = await restoreSession(async () => new Response(new ReadableStream({
    pull(controller) {
      controller.enqueue(new Uint8Array(SESSION_RESPONSE_MAX_BYTES + 1));
    },
    cancel() {
      cancels += 1;
    },
  }, { highWaterMark: 0 }), { status: 200 }));
  assert.equal(oversized.kind, "error");
  assert.equal(cancels, 1);

  const session = {
    status: "authenticated",
    user: { id: "u".repeat(64), name: "あ".repeat(80), email: `${"a".repeat(242)}@example.test` },
  };
  const largest = await restoreSession(async () => Response.json(session));
  assert.equal(largest.kind, "authenticated");
});
