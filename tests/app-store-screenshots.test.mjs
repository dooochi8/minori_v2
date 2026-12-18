import assert from "node:assert/strict";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";

import {
  APP_STORE_ACCEPTED_PIXELS,
  APP_STORE_DEVICES,
  appStoreScreenshotProblems,
  devicePixels,
  inspectPng,
  nonExampleEmails,
  parseDevice,
} from "../scripts/app-store-screenshot-rules.mjs";
import { SAMPLE_ACCOUNT, renderManifest, shotFileName } from "../scripts/app-store-screenshots.mjs";

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}

function png({ width, height, colorType = 2, extra = [] }) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = colorType;
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  const row = Buffer.alloc(1 + width * channels);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    ...extra,
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test("端末ごとのエミュレーションの画素数が App Store の受け付ける大きさに入る", () => {
  assert.deepEqual(Object.keys(APP_STORE_DEVICES).sort(), Object.keys(APP_STORE_ACCEPTED_PIXELS).sort());
  for (const [name, device] of Object.entries(APP_STORE_DEVICES)) {
    const pixels = devicePixels(device);
    assert.ok(
      APP_STORE_ACCEPTED_PIXELS[name].some((size) => size.width === pixels.width && size.height === pixels.height),
      `${name}: ${pixels.width}×${pixels.height}`,
    );
    assert.ok(pixels.height > pixels.width, `${name} は縦向きで撮る`);
  }
  assert.deepEqual(devicePixels(APP_STORE_DEVICES["iphone-6.9"]), { width: 1320, height: 2868 });
  assert.deepEqual(devicePixels(APP_STORE_DEVICES["ipad-13"]), { width: 2064, height: 2752 });
});

test("parseDevice は決めた端末だけを受け付け、省略は null", () => {
  assert.equal(parseDevice(undefined), null);
  assert.equal(parseDevice("ipad-13").name, "ipad-13");
  assert.deepEqual(parseDevice("iphone-6.9").viewport, { width: 440, height: 956 });
  assert.throws(() => parseDevice("iphone-15"), /--device は iphone-6\.9・ipad-13 のどれか/u);
  assert.throws(() => parseDevice(true), /--device は/u);
  assert.throws(() => parseDevice("toString"), /--device は/u);
});

test("inspectPng は大きさと透過を読み、PNG でないものを拒む", () => {
  assert.deepEqual(inspectPng(png({ width: 3, height: 2 })), { width: 3, height: 2, colorType: 2, transparent: false });
  assert.equal(inspectPng(png({ width: 2, height: 2, colorType: 6 })).transparent, true);
  assert.equal(inspectPng(png({ width: 2, height: 2, colorType: 4 })).transparent, true);
  assert.equal(inspectPng(png({ width: 2, height: 2, extra: [chunk("tRNS", Buffer.from([0, 0, 0, 0, 0, 0]))] })).transparent, true);
  assert.throws(() => inspectPng(Buffer.from("not a png at all, just some bytes here")), /PNG ではない/u);
  assert.throws(() => inspectPng(png({ width: 2, height: 2 }).subarray(0, 40)), /IEND/u);
});

test("appStoreScreenshotProblems は大きさ違いと透過を問題として返す", () => {
  const ok = png({ width: 1320, height: 2868 });
  assert.deepEqual(appStoreScreenshotProblems(ok, "iphone-6.9"), []);
  assert.deepEqual(appStoreScreenshotProblems(png({ width: 1290, height: 2796 }), "iphone-6.9"), []);
  assert.deepEqual(appStoreScreenshotProblems(png({ width: 2064, height: 2752 }), "ipad-13"), []);
  assert.match(appStoreScreenshotProblems(ok, "ipad-13")[0], /1320×2868 は ipad-13 の受け付ける大きさ/u);
  assert.match(appStoreScreenshotProblems(png({ width: 1320, height: 2868 - 1 }), "iphone-6.9")[0], /受け付ける大きさ/u);
  assert.deepEqual(appStoreScreenshotProblems(png({ width: 1320, height: 2868, colorType: 6 }), "iphone-6.9"), ["透過（アルファチャンネルか tRNS）がある。App Store は透過を受け付けない"]);
  assert.match(appStoreScreenshotProblems(ok, "watch")[0], /決まっていない端末/u);
  assert.deepEqual(appStoreScreenshotProblems(Buffer.from("x".repeat(40)), "iphone-6.9"), ["PNG ではない"]);
});

test("nonExampleEmails は例示用ドメイン以外のメールアドレスだけを返す", () => {
  assert.deepEqual(nonExampleEmails("見本 はな hana@example.com verify-1@example.invalid a@b.example x@foo.test"), []);
  assert.deepEqual(nonExampleEmails("連絡先 parent.taro@gmail.com と hana@example.com と parent.taro@gmail.com"), ["parent.taro@gmail.com"]);
  assert.deepEqual(nonExampleEmails("staff@example.com.evil.jp"), ["staff@example.com.evil.jp"]);
  assert.deepEqual(nonExampleEmails("園の連絡 HANA@EXAMPLE.ORG"), []);
  assert.deepEqual(nonExampleEmails(""), []);
});

test("見本の利用者は例示用のメールアドレスで、マニフェストは判定を表にする", () => {
  assert.deepEqual(nonExampleEmails(SAMPLE_ACCOUNT.email), []);
  assert.equal(shotFileName(0, "home"), "01-home.png");
  assert.equal(shotFileName(9, "shared"), "10-shared.png");
  const manifest = renderManifest({
    runId: "r1",
    rows: [
      { device: "iphone-6.9", file: "iphone-6.9/01-home.png", width: 1320, height: 2868, problems: [] },
      { device: "ipad-13", file: "ipad-13/01-home.png", width: 10, height: 10, problems: ["小さい"] },
    ],
  });
  assert.match(manifest, /\| iphone-6\.9 \| iphone-6\.9\/01-home\.png \| 1320×2868 \| OK \|/u);
  assert.match(manifest, /\| ipad-13 \| ipad-13\/01-home\.png \| 10×10 \| NG: 小さい \|/u);
});
