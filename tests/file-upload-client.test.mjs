import assert from "node:assert/strict";
import test from "node:test";
import { createPngUpload, isUploadablePngFile } from "../apps/client/dist/types/app/file-upload/model.js";

const png = () => {
  const bytes = new Uint8Array(57);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  bytes.set([0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0], 8);
  return new File([bytes], "sample.png", { type: "image/png" });
};
const now = 1_800_000_000_000;
const fileId = "file-123";
const url = `https://${"a".repeat(32)}.r2.cloudflarestorage.com/test-bucket/private/org-1/user-1/${fileId}.png?X-Amz-Signature=${"b".repeat(64)}`;
const grant = { file_id: fileId, upload_url: url, expires_at: new Date(now + 60_000).toISOString() };
const garden = { userId: "user-1", organizations: [{ id: "org-1", name: "合成園", slug: "garden", role: "member", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }] };

test("画像送信は明示実行だけで開始し、現在主体確認・PUT・complete後だけreadyになる", async () => {
  const calls = [];
  const request = async (path, init) => {
    calls.push({ path, init });
    if (path === "/api/v1/organizations") return Response.json(garden);
    if (path === "/api/v1/organizations/org-1/uploads") return Response.json(grant, { status: 201 });
    if (path === url) return new Response(null, { status: 200 });
    assert.equal(path, `/api/v1/files/${fileId}/complete`);
    return Response.json({ file_id: fileId, status: "ready" });
  };
  const upload = createPngUpload({ file: png(), userId: "user-1", organizationId: "org-1", request, now: () => now });
  assert.equal(calls.length, 0);
  assert.deepEqual(await upload.run(new AbortController().signal), { kind: "ready", fileId });
  const put = calls.find((call) => call.init.method === "PUT");
  assert.equal(put.init.credentials, "omit");
  assert.equal(put.init.redirect, "error");
  assert.equal(put.init.referrerPolicy, "no-referrer");
  assert.equal(put.init.headers["content-type"], "image/png");
  assert.equal(put.init.headers["content-length"], undefined);
  assert.equal(put.init.body.size, 57);
  assert.equal(calls.filter((call) => call.path === "/api/v1/organizations").length, 3);
});

function fixture(override = async () => undefined) {
  const calls = [];
  const request = async (path, init) => {
    calls.push({ path, init });
    const result = await override(path, init, calls);
    if (result) return result;
    if (path === "/api/v1/organizations") return Response.json(garden);
    if (path.endsWith("/uploads")) return Response.json(grant, { status: 201 });
    if (path === url) return new Response(null, { status: 200 });
    return Response.json({ file_id: fileId, status: "ready" });
  };
  return { calls, upload: createPngUpload({ file: png(), userId: "user-1", organizationId: "org-1", request, now: () => now }) };
}

test("未設定503ではPUTせず、同じ初期化キーでのみ明示再試行する", async () => {
  const { calls, upload } = fixture(async (path) => path.endsWith("/uploads") ? new Response(null, { status: 503 }) : undefined);
  for (let i = 0; i < 2; i++) assert.deepEqual(await upload.run(new AbortController().signal), { kind: "unavailable" });
  const initializations = calls.filter((c) => c.path.endsWith("/uploads"));
  assert.equal(initializations[0].init.headers["Idempotency-Key"], initializations[1].init.headers["Idempotency-Key"]);
  assert.equal(calls.some((c) => c.init.method === "PUT"), false);
});

test("complete応答喪失の再試行はPUTや初期化を繰り返さない", async () => {
  let attempt = 0;
  const { calls, upload } = fixture(async (path) => { if (path.endsWith("/complete") && attempt++ === 0) throw new Error("synthetic response lost"); });
  assert.deepEqual(await upload.run(new AbortController().signal), { kind: "failed" });
  assert.deepEqual(await upload.run(new AbortController().signal), { kind: "ready", fileId });
  assert.equal(calls.filter((c) => c.init.method === "PUT").length, 1);
  assert.equal(calls.filter((c) => c.path.endsWith("/uploads")).length, 1);
  const completions = calls.filter((c) => c.path.endsWith("/complete"));
  assert.equal(completions[0].init.headers["Idempotency-Key"], completions[1].init.headers["Idempotency-Key"]);
});

test("別人・別園・任意origin・別keyのgrantを拒否し画像を送らない", async () => {
  for (const upload_url of [url.replace("user-1", "user-2"), url.replace("org-1", "org-2"), url.replace(".r2.cloudflarestorage.com", ".example.test"), url.replace("file-123.png", "other.png"), url.replace("https:", "http:"), url.replace("/test-bucket/", "//")]) {
    const { calls, upload } = fixture(async (path) => path.endsWith("/uploads") ? Response.json({ ...grant, upload_url }, { status: 201 }) : undefined);
    assert.deepEqual(await upload.run(new AbortController().signal), { kind: "invalid" });
    assert.equal(calls.some((c) => c.init.method === "PUT"), false);
  }
});

test("初期化待ちでCookie主体が変わるとPUT前に拒否する", async () => {
  let checks = 0;
  const { calls, upload } = fixture(async (path) => path === "/api/v1/organizations" && ++checks === 2 ? Response.json({ ...garden, userId: "user-2" }) : undefined);
  assert.deepEqual(await upload.run(new AbortController().signal), { kind: "unauthorized" });
  assert.equal(calls.some((c) => c.init.method === "PUT"), false);
});

test("PUT後に所属がなくなるとcompleteしない", async () => {
  let checks = 0;
  const { calls, upload } = fixture(async (path) => path === "/api/v1/organizations" && ++checks === 3 ? Response.json({ userId: "user-1", organizations: [] }) : undefined);
  assert.deepEqual(await upload.run(new AbortController().signal), { kind: "forbidden" });
  assert.equal(calls.some((c) => c.path.endsWith("/complete")), false);
});

test("中止後に遅い初期化が成功してもPUTせず、連打も送信を増やさない", async () => {
  let release;
  let entered;
  const initialized = new Promise((r) => { entered = r; });
  const { calls, upload } = fixture(async (path) => {
    if (path.endsWith("/uploads")) { entered(); return new Promise((r) => { release = r; }); }
  });
  const controller = new AbortController();
  const first = upload.run(controller.signal);
  await initialized;
  assert.deepEqual(await upload.run(new AbortController().signal), { kind: "busy" });
  controller.abort();
  release(Response.json(grant, { status: 201 }));
  assert.deepEqual(await first, { kind: "aborted" });
  assert.equal(calls.some((c) => c.init.method === "PUT"), false);
});

test("サーバー拒否・期限切れ・不正completeを成功にしない", async () => {
  for (const [response, kind] of [
    [() => Response.json({ code: "FILE_REJECTED" }, { status: 409 }), "rejected"],
    [() => Response.json({ code: "UPLOAD_EXPIRED" }, { status: 409 }), "expired"],
    [() => Response.json({ file_id: "other", status: "ready" }), "invalid"],
  ]) {
    const { upload } = fixture(async (path) => path.endsWith("/complete") ? response() : undefined);
    assert.deepEqual(await upload.run(new AbortController().signal), { kind });
  }
});

test("PNG・容量・名前を送信前検査し、JPEG/空/過大画像は保存しない", async () => {
  for (const file of [new File([], "empty.png", { type: "image/png" }), new File(["x"], "x.jpg", { type: "image/jpeg" }), new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.png", { type: "image/png" }), new File(["x"], "a/b.png", { type: "image/png" })]) {
    assert.equal(isUploadablePngFile(file), false);
    const upload = createPngUpload({ file, userId: "user-1", organizationId: "org-1", request: async () => { assert.fail("must not fetch"); } });
    assert.deepEqual(await upload.run(new AbortController().signal), { kind: "invalid" });
  }
});

test("過大JSON応答は読み捨て、URLを返却結果へ複製しない", async () => {
  const { calls, upload } = fixture(async (path) => path.endsWith("/uploads") ? new Response("x".repeat(8193), { status: 201 }) : undefined);
  assert.deepEqual(await upload.run(new AbortController().signal), { kind: "failed" });
  assert.equal(calls.some((c) => c.init.method === "PUT"), false);
});
