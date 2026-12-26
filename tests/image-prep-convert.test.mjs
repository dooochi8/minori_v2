import assert from "node:assert/strict";
import test from "node:test";
import { inflateSync } from "node:zlib";

import fc from "fast-check";

import { FileStorageError, validatePng } from "../apps/api/dist/domain/files/index.js";
import { isUploadablePngFile } from "../apps/client/dist/types/app/file-upload/model.js";
import { crc32, encodeMinimalPng, isMinimalRgbaPng, storedDeflate, streamDeflate } from "../apps/client/dist/types/app/file-upload/png-encoder.js";
import { MAX_SOURCE_IMAGE_BYTES, PNG_LONG_EDGE_STEPS, fittedSize, prepareImageForUpload } from "../apps/client/dist/types/app/file-upload/prepare-image.js";

const MAX_PNG_BYTES = 5 * 1024 * 1024;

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

function cameraJpeg(name = "image.jpg", bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 0, 0xff, 0xd9])) {
  return new File([bytes], name, { type: "image/jpeg" });
}

const prepare = (file, overrides = {}) => prepareImageForUpload(file, { decoder: fakeDecoder({ width: 4032, height: 3024 }), deflate: streamDeflate, signal: new AbortController().signal, ...overrides });

test("最小PNGの書き出しは画素をそのまま保ち、サーバーの検査を通る（圧縮あり・無圧縮の両方）", async () => {
  await fc.assert(fc.asyncProperty(
    fc.integer({ min: 1, max: 24 }), fc.integer({ min: 1, max: 24 }), fc.integer(), fc.boolean(),
    async (width, height, seed, stored) => {
      const data = noisePixels(width, height, seed);
      for (let index = 3; index < data.length; index += 4) data[index] = (seed + index) & 0xff;
      const bytes = await encodeMinimalPng({ width, height, data }, stored ? storedDeflate : streamDeflate);
      const decoded = decodeMinimalPng(bytes);
      assert.deepEqual(decoded.types, ["IHDR", "IDAT", "IEND"]);
      assert.deepEqual([decoded.width, decoded.height], [width, height]);
      assert.ok(Buffer.from(decoded.pixels).equals(Buffer.from(data.buffer)), `${width}x${height} の画素が読み戻せない`);
      assert.deepEqual(isMinimalRgbaPng(bytes), { width, height });
      await validatePng(bytes);
    },
  ), { numRuns: 120, seed: 765 });
});

test("無圧縮のzlibは65535バイトを超える行の列でも正しく区切る", async () => {
  const data = noisePixels(200, 120, 7);
  const bytes = await encodeMinimalPng({ width: 200, height: 120, data }, storedDeflate);
  assert.ok(bytes.length > 65_535 * 1.4);
  assert.ok(Buffer.from(decodeMinimalPng(bytes).pixels).equals(Buffer.from(data.buffer)), "無圧縮で書いた画素が読み戻せない");
  await validatePng(bytes);
});

test("形の合わない画素列は書き出さない", async () => {
  for (const image of [{ width: 0, height: 1, data: new Uint8Array(0) }, { width: 2, height: 2, data: new Uint8Array(15) }, { width: 1.5, height: 2, data: new Uint8Array(12) }]) {
    await assert.rejects(encodeMinimalPng(image, streamDeflate), RangeError);
  }
});

test("CRC-32は PNG 仕様の検査値と一致する", () => {
  assert.equal(crc32(new TextEncoder().encode("IEND")), 0xae426082);
});

test("iPhoneのカメラ写真（4032×3024のJPEG）は長辺2048pxのPNGに変わり、そのまま送れる", async () => {
  const decoder = fakeDecoder({ width: 4032, height: 3024, pixels: (w, h) => new Uint8ClampedArray(w * h * 4).fill(200) });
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
});

test("PNGにして5 MiBを超えるときは段階的に縮め、5 MiB以内の最初の大きさで送る", async () => {
  const decoder = fakeDecoder({ width: 4032, height: 3024 });
  const result = await prepare(cameraJpeg(), { decoder, deflate: storedDeflate });
  assert.equal(result.kind, "ready");
  assert.deepEqual([result.width, result.height], [1280, 960]);
  assert.ok(result.file.size <= MAX_PNG_BYTES);
  assert.deepEqual(decoder.log, ["decode", "2048x1536", "1600x1200", "1280x960", "close"]);
  await validatePng(new Uint8Array(await result.file.arrayBuffer()));
});

test("一番小さい段（長辺640px）は無圧縮でも5 MiBに収まるので、写真は必ず送れる大きさになる", () => {
  const last = PNG_LONG_EDGE_STEPS.at(-1);
  const worst = 8 + 25 + 12 + 2 + Math.ceil(((last * 4 + 1) * last) / 65_535) * 5 + (last * 4 + 1) * last + 4 + 12;
  assert.ok(worst <= MAX_PNG_BYTES, `${worst}`);
});

test("サーバーの形のPNGは作り直さずにそのまま使い、余分なchunkのあるPNG（iPhoneのスクショ等）は作り直す", async () => {
  const minimal = await encodeMinimalPng({ width: 3, height: 2, data: noisePixels(3, 2) }, streamDeflate);
  const passthrough = fakeDecoder({ width: 3, height: 2 });
  const kept = await prepare(new File([minimal], "shot.PNG", { type: "image/png" }), { decoder: passthrough });
  assert.deepEqual([kept.kind, kept.converted, kept.width, kept.height, kept.file.name], ["ready", false, 3, 2, "shot.png"]);
  assert.deepEqual(new Uint8Array(await kept.file.arrayBuffer()), minimal);
  assert.deepEqual(passthrough.log, []);

  const chunks = readChunks(minimal);
  const iccp = new Uint8Array([0, 0, 0, 1, 0x69, 0x43, 0x43, 0x50, 0, 0, 0, 0, 0]);
  const withProfile = new Uint8Array([...minimal.subarray(0, 33), ...iccp, ...minimal.subarray(33)]);
  assert.equal(chunks[0].type, "IHDR");
  assert.equal(isMinimalRgbaPng(withProfile), null);
  await assert.rejects(validatePng(withProfile), FileStorageError);
  const rebuilt = fakeDecoder({ width: 1170, height: 2532, pixels: (w, h) => new Uint8ClampedArray(w * h * 4).fill(90) });
  const converted = await prepare(new File([withProfile], "IMG_0001.png", { type: "image/png" }), { decoder: rebuilt });
  assert.deepEqual([converted.kind, converted.converted, converted.width, converted.height], ["ready", true, 946, 2048]);
  await validatePng(new Uint8Array(await converted.file.arrayBuffer()));
});

test("選べない画像は送る前に理由つきで断り、読み込みにも進まない", async () => {
  const cases = [
    [new File([], "image.jpg", { type: "image/jpeg" }), "empty"],
    [new File([new Uint8Array(MAX_SOURCE_IMAGE_BYTES + 1)], "image.jpg", { type: "image/jpeg" }), "source_too_large"],
    [new File(["x"], "IMG_0001.HEIC", { type: "image/heic" }), "unsupported_type"],
    [new File(["x"], "image.png", { type: "image/jpeg" }), "unsupported_type"],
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

test("写真を変換できない端末・読めない写真・描画の失敗は、黙らずに理由を返す", async () => {
  assert.deepEqual(await prepare(cameraJpeg(), { decoder: null }), { kind: "unsupported_device" });
  assert.deepEqual(await prepare(cameraJpeg(), { decoder: { decode: async () => ({ kind: "unreadable" }) } }), { kind: "unreadable" });
  const log = [];
  const broken = { decode: async () => ({ kind: "decoded", image: { width: 10, height: 10, rasterize() { throw new Error("CANVAS_UNAVAILABLE"); }, close() { log.push("close"); } } }) };
  assert.deepEqual(await prepare(cameraJpeg(), { decoder: broken }), { kind: "unreadable" });
  assert.deepEqual(log, ["close"]);
  assert.deepEqual(await prepare(cameraJpeg(), { decoder: fakeDecoder({ width: 0, height: 10 }) }), { kind: "unreadable" });
});

test("選び直し・解除で中止した変換は結果を返さず、読み込んだ画像を閉じる", async () => {
  const controller = new AbortController();
  const decoder = fakeDecoder({ width: 4032, height: 3024 });
  const original = decoder.decode.bind(decoder);
  decoder.decode = async (file) => { const decoded = await original(file); controller.abort(); return decoded; };
  await assert.rejects(prepare(cameraJpeg(), { decoder, signal: controller.signal }), { name: "AbortError" });
  assert.deepEqual(decoder.log, ["decode", "close"]);
});
