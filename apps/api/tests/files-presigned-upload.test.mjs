import assert from "node:assert/strict";
import test from "node:test";
import { verifySyntheticPut } from "./helpers/files-synthetic-s3.mjs";

const NOW = Date.parse("2026-09-30T12:00:00.123Z");
const configuration = {
  accountId: "a".repeat(32), bucketName: "local-synthetic-uploads",
  accessKeyId: "b".repeat(32), secretAccessKey: "c".repeat(64),
};

test("R2 PUT署名はkey・MIME・バイト数・短期期限を固定し外部通信しない", async (t) => {
  const network = t.mock.method(globalThis, "fetch", () => { throw new Error("network prohibited"); });
  const { createR2PresignedUploadIssuer } = await import("../dist/domain/files/presigned-upload.js");
  const issuer = createR2PresignedUploadIssuer(configuration, { now: () => NOW });
  const request = {
    objectKey: "private/garden-a/user-a/file-a.png", contentType: "image/png",
    maxBytes: 70, expiresAtMs: NOW + 900_000,
  };
  const grant = await issuer.issue(request);
  const url = new URL(grant.url);
  assert.equal(grant.method, "PUT");
  assert.equal(url.origin, `https://${configuration.accountId}.r2.cloudflarestorage.com`);
  assert.equal(url.pathname, `/${configuration.bucketName}/${request.objectKey}`);
  assert.equal(url.searchParams.get("X-Amz-SignedHeaders"), "content-length;content-type;host");
  assert.equal(url.searchParams.get("X-Amz-Expires"), "900");
  assert.equal(url.searchParams.get("X-Amz-Date"), "20260930T120000Z");
  assert.match(url.searchParams.get("X-Amz-Signature"), /^[a-f0-9]{64}$/u);
  assert.equal(grant.expiresAtMs, request.expiresAtMs);
  assert.equal(network.mock.callCount(), 0);
});

test("独立HMAC検査でPUTの改ざん・MIME・容量・期限・別keyを拒否する", async () => {
  const { createR2PresignedUploadIssuer } = await import("../dist/domain/files/presigned-upload.js");
  const issuer = createR2PresignedUploadIssuer(configuration, { now: () => NOW });
  const grant = await issuer.issue({ objectKey: "private/garden-a/user-a/file-a.png", contentType: "image/png", maxBytes: 70, expiresAtMs: NOW + 900_000 });
  const input = { url: grant.url, method: "PUT", headers: { "content-type": "image/png", "content-length": "70" }, bytes: Buffer.alloc(70), now: NOW, configuration };
  assert.equal(verifySyntheticPut(input), "private/garden-a/user-a/file-a.png");
  const changedKey = new URL(grant.url); changedKey.pathname = changedKey.pathname.replace("file-a", "file-b");
  const changedExpiry = new URL(grant.url); changedExpiry.searchParams.set("X-Amz-Expires", "901");
  for (const change of [
    { method: "GET" }, { url: changedKey.href }, { url: changedExpiry.href },
    { headers: { ...input.headers, "content-type": "text/plain" } },
    { headers: { ...input.headers, "content-length": "71" }, bytes: Buffer.alloc(71) },
    { bytes: Buffer.alloc(71) }, { now: NOW + 900_000 },
  ]) assert.equal(verifySyntheticPut({ ...input, ...change }), null);
});

test("秒への丸めはDB期限を延ばさずcanonicalなエンコード済みkeyを維持する", async () => {
  const { createR2PresignedUploadIssuer } = await import("../dist/domain/files/presigned-upload.js");
  const issuer = createR2PresignedUploadIssuer(configuration, { now: () => NOW });
  const objectKey = "private/garden%3Aa/user%2Fb/file-a.png";
  const grant = await issuer.issue({ objectKey, contentType: "image/png", maxBytes: 1, expiresAtMs: NOW + 1_234 });
  const url = new URL(grant.url);
  assert.equal(url.searchParams.get("X-Amz-Expires"), "1");
  assert.equal(verifySyntheticPut({ url: grant.url, method: "PUT", headers: { "content-type": "image/png", "content-length": "1" }, bytes: Buffer.alloc(1), now: NOW, configuration }), objectKey);
});

test("未設定・不正設定・不正契約・過去／長すぎる期限は署名しない", async () => {
  const { createR2PresignedUploadIssuer } = await import("../dist/domain/files/presigned-upload.js");
  for (const bad of [{ accountId: "https://evil.test" }, { bucketName: "../other" }, { accessKeyId: "" }, { secretAccessKey: "" }]) {
    assert.throws(() => createR2PresignedUploadIssuer({ ...configuration, ...bad }), { message: "presigned_upload_unavailable" });
  }
  const issuer = createR2PresignedUploadIssuer(configuration, { now: () => NOW });
  const input = { objectKey: "private/garden-a/user-a/file-a.png", contentType: "image/png", maxBytes: 1, expiresAtMs: NOW + 30_000 };
  for (const bad of [
    { objectKey: "private/../user-a/file-a.png" }, { objectKey: "private/a/b/f.png?x=1" },
    { objectKey: "private/%zz/b/f.png" }, { contentType: "text/plain" },
    { maxBytes: 0 }, { maxBytes: 5 * 1024 * 1024 + 1 }, { maxBytes: 1.5 },
    { expiresAtMs: NOW }, { expiresAtMs: NOW + 900_001 }, { expiresAtMs: NOW + 1 },
  ]) await assert.rejects(issuer.issue({ ...input, ...bad }), { message: "presigned_upload_unavailable" });
});
