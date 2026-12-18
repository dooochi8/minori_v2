import assert from "node:assert/strict";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";

import { APP_STORE_ACCEPTED_PIXELS, checkAppStoreScreenshot, inspectPng, nonExampleEmails } from "../scripts/app-store-screenshot-rules.mjs";
import { APP_STORE_DEVICE_NAMES, SAMPLE_ACCOUNT, parseCommandLine, renderManifest, screenshotRows, shotFileName } from "../scripts/app-store-screenshots.mjs";
import { DRIVE_DEVICES, devicePixels, parseDevice } from "../scripts/drive-devices.mjs";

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

test("drive の端末のエミュレーションの画素数が App Store の受け付ける大きさに入る", () => {
  assert.deepEqual(APP_STORE_DEVICE_NAMES, Object.keys(APP_STORE_ACCEPTED_PIXELS));
  for (const name of APP_STORE_DEVICE_NAMES) {
    const pixels = devicePixels(DRIVE_DEVICES[name]);
    assert.ok(
      APP_STORE_ACCEPTED_PIXELS[name].some((size) => size.width === pixels.width && size.height === pixels.height),
      `${name}: ${pixels.width}×${pixels.height}`,
    );
    assert.ok(pixels.height > pixels.width, `${name} は縦向きで撮る`);
  }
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
  assert.deepEqual(inspectPng(png({ width: 3, height: 2 })), { width: 3, height: 2, transparent: false });
  assert.equal(inspectPng(png({ width: 2, height: 2, colorType: 6 })).transparent, true);
  assert.equal(inspectPng(png({ width: 2, height: 2, colorType: 4 })).transparent, true);
  assert.equal(inspectPng(png({ width: 2, height: 2, extra: [chunk("tRNS", Buffer.from([0, 0, 0, 0, 0, 0]))] })).transparent, true);
  assert.throws(() => inspectPng(Buffer.from("not a png at all, just some bytes here")), /PNG ではない/u);
  assert.throws(() => inspectPng(png({ width: 2, height: 2 }).subarray(0, 40)), /IEND/u);
});

test("checkAppStoreScreenshot は大きさ違い・透過・PNG でないものを問題として返す", () => {
  const ok = png({ width: 1320, height: 2868 });
  assert.deepEqual(checkAppStoreScreenshot(ok, "iphone-6.9"), { width: 1320, height: 2868, problems: [] });
  assert.deepEqual(checkAppStoreScreenshot(png({ width: 1290, height: 2796 }), "iphone-6.9").problems, []);
  assert.deepEqual(checkAppStoreScreenshot(png({ width: 2064, height: 2752 }), "ipad-13").problems, []);
  assert.match(checkAppStoreScreenshot(ok, "ipad-13").problems[0], /1320×2868 は ipad-13 の受け付ける大きさ/u);
  assert.match(checkAppStoreScreenshot(png({ width: 1320, height: 2868 - 1 }), "iphone-6.9").problems[0], /受け付ける大きさ/u);
  assert.deepEqual(checkAppStoreScreenshot(png({ width: 1320, height: 2868, colorType: 6 }), "iphone-6.9").problems, ["透過（アルファチャンネルか tRNS）がある。App Store は透過を受け付けない"]);
  assert.match(checkAppStoreScreenshot(ok, "watch").problems[0], /決まっていない端末/u);
  assert.deepEqual(checkAppStoreScreenshot(Buffer.from("x".repeat(40)), "iphone-6.9"), { width: null, height: null, problems: ["PNG ではない"] });
});

test("nonExampleEmails は例示用ドメイン以外のメールアドレスだけを返す", () => {
  assert.deepEqual(nonExampleEmails("見本 はな hana@example.com verify-1@example.invalid a@b.example x@foo.test"), []);
  assert.deepEqual(nonExampleEmails("連絡先 parent.taro@gmail.com と hana@example.com と parent.taro@gmail.com"), ["parent.taro@gmail.com"]);
  assert.deepEqual(nonExampleEmails("staff@example.com.evil.jp"), ["staff@example.com.evil.jp"]);
  assert.deepEqual(nonExampleEmails("園の連絡 HANA@EXAMPLE.ORG"), []);
  assert.deepEqual(nonExampleEmails("hana@example.comでログイン中"), []);
  assert.deepEqual(nonExampleEmails("お問い合わせはteacher@school.jpまで"), ["teacher@school.jp"]);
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
      { device: "ipad-13", file: "—", width: null, height: null, problems: ["シナリオが失敗した: x"] },
    ],
  });
  assert.match(manifest, /\| iphone-6\.9 \| iphone-6\.9\/01-home\.png \| 1320×2868 \| OK \|/u);
  assert.match(manifest, /\| ipad-13 \| ipad-13\/01-home\.png \| 10×10 \| NG: 小さい \|/u);
  assert.match(manifest, /\| ipad-13 \| — \| — \| NG: シナリオが失敗した: x \|/u);
});

test("コマンドラインは知らない引数と位置引数を拒み、端末を省略すると両方を撮る", () => {
  assert.deepEqual(parseCommandLine([]), { help: false, devices: ["iphone-6.9", "ipad-13"], aiEnv: false, keep: false, runId: undefined, ports: {} });
  assert.deepEqual(parseCommandLine(["--device", "ipad-13", "--keep", "--api-port", "18788"]).devices, ["ipad-13"]);
  assert.deepEqual(parseCommandLine(["--api-port", "18788"]).ports, { "api-port": "18788" });
  assert.equal(parseCommandLine(["--ai-env"]).aiEnv, true);
  assert.throws(() => parseCommandLine(["ipad-13"]), /positional/u);
  assert.throws(() => parseCommandLine(["--devices", "ipad-13"]), /Unknown option/u);
  assert.throws(() => parseCommandLine(["--device", "iphone-15"]), /--device は iphone-6\.9・ipad-13 のどれか/u);
  assert.throws(() => parseCommandLine(["--api-port"]), /argument missing/u);
});

test("screenshotRows は失敗したシナリオ・枚数の超過を NG の1行にし、撮れた写真は1枚ずつ判定する", async () => {
  const shots = { "01.png": png({ width: 1320, height: 2868 }), "02.png": png({ width: 1320, height: 2868, colorType: 6 }) };
  const readScreenshot = async (name) => shots[name];
  const steps = [{ name: "home", screenshot: "01.png" }, { name: "mail", screenshot: "02.png" }];
  const rows = await screenshotRows({ device: "iphone-6.9", status: "passed", result: { status: "passed", steps }, summary: "s.md", readScreenshot });
  assert.deepEqual(rows.map((row) => [row.file, row.problems.length]), [["iphone-6.9/01-home.png", 0], ["iphone-6.9/02-mail.png", 1]]);
  assert.equal(rows[0].shot, shots["01.png"]);

  const failed = await screenshotRows({ device: "ipad-13", status: "failed", result: { status: "failed", steps }, summary: "e/summary.md", readScreenshot });
  assert.deepEqual(failed.map((row) => [row.file, row.shot, row.problems]), [["—", null, ["シナリオが失敗した: e/summary.md"]]]);
  assert.match((await screenshotRows({ device: "ipad-13", status: "passed", result: null, summary: "x", readScreenshot }))[0].problems[0], /シナリオが失敗した/u);

  for (const count of [0, 11]) {
    const many = Array.from({ length: count }, (_, index) => ({ name: `s${index}`, screenshot: "01.png" }));
    const result = await screenshotRows({ device: "ipad-13", status: "passed", result: { status: "passed", steps: many }, summary: "x", readScreenshot });
    assert.deepEqual(result.map((row) => row.problems[0]), [`画面写真は1〜10枚にする: ${count} 枚`]);
  }
});
