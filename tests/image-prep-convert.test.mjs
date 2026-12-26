import assert from "node:assert/strict";
import test from "node:test";
import { inflateSync } from "node:zlib";

import fc from "fast-check";

import { FileStorageError, validatePng } from "../apps/api/dist/domain/files/index.js";
import { MAX_PNG_BYTES, MAX_PNG_DECODED_BYTES } from "../packages/contracts/dist/index.js";
import { abortIfRequested, yieldUnlessAborted } from "../apps/client/dist/types/app/platform/abort.js";
import { isUploadablePngFile } from "../apps/client/dist/types/app/file-upload/model.js";
import { encodeMinimalPng, storedPngByteLength } from "../apps/client/dist/types/app/file-upload/png-encoder.js";
import { readServerReadyPngSize } from "../apps/client/dist/types/app/file-upload/png-shape.js";
import { MAX_SOURCE_IMAGE_BYTES, PNG_LONG_EDGE_STEPS, candidateSizes, fittedSize, prepareImageForUpload } from "../apps/client/dist/types/app/file-upload/prepare-image.js";

function noisePixels(width, height, seed = 1) {
  const data = new Uint8ClampedArray(width * height * 4);
  let state = seed >>> 0;
  for (let index = 0; index < data.length; index += 1) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    data[index] = index % 4 === 3 ? 255 : state >>> 24;
  }
  return data;
}

function readChunks(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks = [];
  for (let offset = 8; offset < bytes.length;) {
    const length = view.getUint32(offset);
    chunks.push({ type: String.fromCharCode(...bytes.subarray(offset + 4, offset + 8)), data: bytes.subarray(offset + 8, offset + 8 + length) });
    offset += 12 + length;
  }
  return chunks;
}

function decodeMinimalPng(bytes) {
  const chunks = readChunks(bytes);
  const header = new DataView(chunks[0].data.buffer, chunks[0].data.byteOffset, 13);
  const width = header.getUint32(0);
  const height = header.getUint32(4);
  const raw = inflateSync(Buffer.concat(chunks.filter((chunk) => chunk.type === "IDAT").map((chunk) => chunk.data)));
  const stride = width * 4;
  const pixels = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x += 1) {
      const value = raw[y * (stride + 1) + 1 + x];
      const left = x >= 4 ? pixels[y * stride + x - 4] : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const upLeft = x >= 4 && y > 0 ? pixels[(y - 1) * stride + x - 4] : 0;
      const estimate = left + up - upLeft;
      const [a, b, c] = [Math.abs(estimate - left), Math.abs(estimate - up), Math.abs(estimate - upLeft)];
      const paeth = a <= b && a <= c ? left : b <= c ? up : upLeft;
      const predictor = [0, left, up, (left + up) >>> 1, paeth][filter];
      pixels[y * stride + x] = (value + predictor) & 0xff;
    }
  }
  return { width, height, pixels, types: chunks.map((chunk) => chunk.type) };
}

function fakeDecoder({ width, height, pixels = noisePixels, log = [] }) {
  return {
    log,
    async decode() {
      log.push("decode");
      return {
        kind: "decoded",
        image: {
          width, height,
          rasterize(w, h) { log.push(`${w}x${h}`); return { width: w, height: h, data: pixels(w, h) }; },
          close() { log.push("close"); },
        },
      };
    },
  };
}

function cameraJpegBytes() {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 0, 0xff, 0xd9]);
}

function cameraJpeg(name = "image.jpg") {
  return new File([cameraJpegBytes()], name, { type: "image/jpeg" });
}

const live = () => new AbortController().signal;
const prepare = (file, overrides = {}) => prepareImageForUpload(file, { decoder: fakeDecoder({ width: 4032, height: 3024 }), compression: "deflate", signal: live(), ...overrides });
const flat = (value) => (w, h) => new Uint8ClampedArray(w * h * 4).fill(value);

function pngWithChunkAfterHeader(png, type, data) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "ascii");
  Buffer.from(data).copy(chunk, 8);
  const crcInput = chunk.subarray(4, 8 + data.length);
  let crc = 0xffffffff;
  for (const byte of crcInput) { crc ^= byte; for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) === 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1; }
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + data.length);
  return new Uint8Array(Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]));
}

test("最小PNGの書き出しは画素をそのまま保ち、サーバーの検査を通る（圧縮あり・無圧縮の両方）", async () => {
  await fc.assert(fc.asyncProperty(
    fc.integer({ min: 1, max: 24 }), fc.integer({ min: 1, max: 40 }), fc.integer(), fc.constantFrom("deflate", "stored"),
    async (width, height, seed, compression) => {
      const data = noisePixels(width, height, seed);
      for (let index = 3; index < data.length; index += 4) data[index] = (seed + index) & 0xff;
      const bytes = await encodeMinimalPng({ width, height, data }, compression, live());
      const decoded = decodeMinimalPng(bytes);
      assert.deepEqual(decoded.types, ["IHDR", "IDAT", "IEND"]);
      assert.deepEqual([decoded.width, decoded.height], [width, height]);
      assert.ok(Buffer.from(decoded.pixels).equals(Buffer.from(data.buffer)), `${width}x${height} の画素が読み戻せない`);
      assert.deepEqual(await readServerReadyPngSize(bytes), { width, height });
      if (compression === "stored") assert.equal(bytes.length, storedPngByteLength(width, height));
      await validatePng(bytes);
    },
  ), { numRuns: 120, seed: 765 });
});

test("無圧縮のzlibは65535バイトを超える行の列でも正しく区切り、大きさは計算どおり", async () => {
  const data = noisePixels(200, 120, 7);
  const bytes = await encodeMinimalPng({ width: 200, height: 120, data }, "stored", live());
  assert.ok(bytes.length > 65_535 * 1.4);
  assert.equal(bytes.length, storedPngByteLength(200, 120));
  assert.ok(Buffer.from(decodeMinimalPng(bytes).pixels).equals(Buffer.from(data.buffer)), "無圧縮で書いた画素が読み戻せない");
  await validatePng(bytes);
});

test("形の合わない画素列は書き出さない", async () => {
  for (const image of [{ width: 0, height: 1, data: new Uint8Array(0) }, { width: 2, height: 2, data: new Uint8Array(15) }, { width: 1.5, height: 2, data: new Uint8Array(12) }]) {
    await assert.rejects(encodeMinimalPng(image, "deflate", live()), RangeError);
  }
});

test("書き出しは32行ごとに処理を譲り、その間の画面の操作（中止の押下など）を待たせない", async () => {
  for (const compression of ["deflate", "stored"]) {
    let ticks = 0;
    let finished = false;
    const tick = () => { if (!finished) { ticks += 1; setTimeout(tick, 0); } };
    setTimeout(tick, 0);
    await encodeMinimalPng({ width: 256, height: 768, data: noisePixels(256, 768) }, compression, live());
    finished = true;
    assert.ok(ticks >= 768 / 32 - 1, `${compression}: 書き出しの間にほかの処理が ${ticks} 回しか動かない`);
  }
});

test("iPhoneのカメラ写真（4032×3024のJPEG）は長辺2048pxのPNGに変わり、そのまま送れる", async () => {
  const decoder = fakeDecoder({ width: 4032, height: 3024, pixels: flat(200) });
  const result = await prepare(cameraJpeg(), { decoder });
  assert.equal(result.kind, "ready");
  assert.deepEqual([result.width, result.height, result.converted], [2048, 1536, true]);
  assert.equal(result.file.name, "image.png");
  assert.equal(result.file.type, "image/png");
  assert.equal(isUploadablePngFile(result.file), true);
  await validatePng(new Uint8Array(await result.file.arrayBuffer()));
  assert.deepEqual(decoder.log, ["decode", "2048x1536", "close"]);
});

test("縦向きの写真は縦長のまま縮め、元が小さい写真は拡大しない", () => {
  assert.deepEqual(fittedSize(3024, 4032, 2048), { width: 1536, height: 2048 });
  assert.deepEqual(fittedSize(640, 480, 2048), { width: 640, height: 480 });
  assert.deepEqual(fittedSize(10_000, 3, 2048), { width: 2048, height: 1 });
  assert.deepEqual(candidateSizes({ width: 700, height: 500 }, "deflate"), [{ width: 700, height: 500 }, { width: 640, height: 457 }]);
});

test("PNGにして5 MiBを超えるときは段階的に縮め、5 MiB以内の最初の大きさで送る", async () => {
  const decoder = fakeDecoder({ width: 4032, height: 3024 });
  const result = await prepare(cameraJpeg(), { decoder });
  assert.equal(result.kind, "ready");
  assert.deepEqual([result.width, result.height], [1280, 960]);
  assert.ok(result.file.size <= MAX_PNG_BYTES);
  assert.deepEqual(decoder.log, ["decode", "2048x1536", "1600x1200", "1280x960", "close"]);
  await validatePng(new Uint8Array(await result.file.arrayBuffer()));
});

test("無圧縮しか使えない端末（iOS 16.3以前）は、5 MiBに収まらない段を描かずに飛ばす", async () => {
  const decoder = fakeDecoder({ width: 4032, height: 3024 });
  const result = await prepare(cameraJpeg(), { decoder, compression: "stored" });
  assert.deepEqual([result.kind, result.width, result.height], ["ready", 1280, 960]);
  assert.deepEqual(decoder.log, ["decode", "1280x960", "close"]);
  await validatePng(new Uint8Array(await result.file.arrayBuffer()));
});

test("一番小さい段（長辺640px）は無圧縮の雑音でも5 MiBに収まるので、読めた写真は必ず送れる大きさになる", async () => {
  const last = PNG_LONG_EDGE_STEPS.at(-1);
  const bytes = await encodeMinimalPng({ width: last, height: last, data: noisePixels(last, last) }, "stored", live());
  assert.ok(bytes.length <= MAX_PNG_BYTES, `${bytes.length}`);
});

test("サーバーの形のPNGは作り直さずにそのまま使う", async () => {
  const minimal = await encodeMinimalPng({ width: 3, height: 2, data: noisePixels(3, 2) }, "deflate", live());
  const decoder = fakeDecoder({ width: 3, height: 2 });
  const kept = await prepare(new File([minimal], "shot.PNG", { type: "image/png" }), { decoder });
  assert.deepEqual([kept.kind, kept.converted, kept.width, kept.height, kept.file.name], ["ready", false, 3, 2, "shot.png"]);
  assert.deepEqual(new Uint8Array(await kept.file.arrayBuffer()), minimal);
  assert.deepEqual(decoder.log, []);
});

test("サーバーが断るPNG（余分なchunk・CRCの誤り・展開の不一致・展開後40 MiB超・5 MiB超）は作り直してから送る", async () => {
  const minimal = await encodeMinimalPng({ width: 3, height: 2, data: noisePixels(3, 2) }, "deflate", live());
  const brokenCrc = new Uint8Array(minimal);
  brokenCrc[minimal.length - 13] ^= 0xff;
  const hugeHeader = new Uint8Array(minimal);
  new DataView(hugeHeader.buffer).setUint32(16, 3300);
  new DataView(hugeHeader.buffer).setUint32(20, 3300);
  const oversized = await encodeMinimalPng({ width: 1200, height: 1200, data: noisePixels(1200, 1200) }, "stored", live());
  assert.ok(oversized.length > MAX_PNG_BYTES);
  assert.ok((3300 * 4 + 1) * 3300 > MAX_PNG_DECODED_BYTES);
  const cases = {
    "sRGB chunk 入り（iPhone のスクショの形）": pngWithChunkAfterHeader(minimal, "sRGB", [0]),
    "CRC の誤り": brokenCrc,
    "IHDR と展開後の長さが合わない": pngWithChunkAfterHeader(minimal.subarray(0, 8), "IHDR", [0, 0, 0, 4, 0, 0, 0, 2, 8, 6, 0, 0, 0]),
    "展開後 40 MiB 超の宣言": hugeHeader,
    "5 MiB 超": oversized,
  };
  for (const [label, bytes] of Object.entries(cases)) {
    if (label !== "5 MiB 超") await assert.rejects(validatePng(bytes), FileStorageError, `${label}: サーバーがそのままでは断るはず`);
    const decoder = fakeDecoder({ width: 1170, height: 2532, pixels: flat(90) });
    const prepared = await prepare(new File([bytes], "IMG_0001.png", { type: "image/png" }), { decoder });
    assert.deepEqual([prepared.kind, prepared.converted, prepared.width, prepared.height], ["ready", true, 946, 2048], label);
    await validatePng(new Uint8Array(await prepared.file.arrayBuffer()));
  }
});

test("MIMEが空でも中身がJPEGなら写真として扱い、MIMEと中身が食い違う画像は断る", async () => {
  const decoder = fakeDecoder({ width: 30, height: 20, pixels: flat(1) });
  const untyped = await prepare(new File([cameraJpegBytes()], "photo", { type: "" }), { decoder });
  assert.deepEqual([untyped.kind, untyped.file.name, untyped.width], ["ready", "photo.png", 30]);
  assert.deepEqual(await prepare(new File([cameraJpegBytes()], "fake.png", { type: "image/png" })), { kind: "unsupported_type" });
  assert.deepEqual(await prepare(new File(["text"], "note", { type: "" })), { kind: "unsupported_type" });
});

test("選べない画像は送る前に理由つきで断り、読み込みにも進まない", async () => {
  const cases = [
    [new File([], "image.jpg", { type: "image/jpeg" }), "empty"],
    [new File([new Uint8Array(MAX_SOURCE_IMAGE_BYTES + 1)], "image.jpg", { type: "image/jpeg" }), "source_too_large"],
    [new File(["x"], "IMG_0001.HEIC", { type: "image/heic" }), "unsupported_type"],
    [new File(["x"], "a.gif", { type: "image/gif" }), "unsupported_type"],
    [new File(["x"], " image.jpg", { type: "image/jpeg" }), "invalid_name"],
    [new File(["x"], "a/b.jpg", { type: "image/jpeg" }), "invalid_name"],
  ];
  for (const [file, kind] of cases) {
    const decoder = fakeDecoder({ width: 10, height: 10 });
    assert.deepEqual(await prepare(file, { decoder }), { kind }, file.name);
    assert.deepEqual(decoder.log, [], file.name);
  }
});

test("読めない写真と描画の失敗は、黙らずに理由を返して読み込んだ画像を閉じる", async () => {
  assert.deepEqual(await prepare(cameraJpeg(), { decoder: { decode: async () => ({ kind: "unreadable" }) } }), { kind: "unreadable" });
  const log = [];
  const broken = { decode: async () => ({ kind: "decoded", image: { width: 10, height: 10, rasterize() { throw new Error("CANVAS_UNAVAILABLE"); }, close() { log.push("close"); } } }) };
  assert.deepEqual(await prepare(cameraJpeg(), { decoder: broken }), { kind: "unreadable" });
  assert.deepEqual(log, ["close"]);
});

test("選び直し・解除で中止した変換は、書き出しの途中で止まり、結果を返さず画像を閉じる", async () => {
  const controller = new AbortController();
  const log = [];
  const decoder = { decode: async () => ({ kind: "decoded", image: { width: 2048, height: 1536, rasterize(w, h) { log.push(`${w}x${h}`); controller.abort(); return { width: w, height: h, data: noisePixels(w, h) }; }, close() { log.push("close"); } } }) };
  await assert.rejects(prepare(cameraJpeg(), { decoder, signal: controller.signal }), { name: "AbortError" });
  assert.deepEqual(log, ["2048x1536", "close"]);
});

test("abortIfRequested は中止の理由を投げ、理由がない古い端末でも AbortError を投げる", () => {
  assert.doesNotThrow(() => abortIfRequested(live()));
  const reason = new Error("選び直し");
  const controller = new AbortController();
  controller.abort(reason);
  assert.throws(() => abortIfRequested(controller.signal), (error) => error === reason);
  assert.throws(() => abortIfRequested({ aborted: true, reason: undefined }), { name: "AbortError" });
});

test("yieldUnlessAborted は処理を一度譲ってから戻り、譲っている間の中止はその場で投げる", async () => {
  const order = [];
  setTimeout(() => order.push("other task"), 0);
  await yieldUnlessAborted(live());
  order.push("resumed");
  assert.deepEqual(order, ["other task", "resumed"]);
  const controller = new AbortController();
  const waiting = yieldUnlessAborted(controller.signal);
  controller.abort();
  await assert.rejects(waiting, { name: "AbortError" });
});
