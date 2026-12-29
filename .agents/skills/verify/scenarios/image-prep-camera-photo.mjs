import { validatePng } from "../../../../apps/api/dist/domain/files/index.js";

import { EXIF_MARKERS, gpsLatitudeBytes, withCameraExif } from "./support/exif-jpeg.mjs";
import { decodeRgbaPng, pngChunkTypes, withChunkAfterHeader } from "./support/png-read.mjs";

export const feature = "ai-compose";
export const screens = ["image-prep"];

const PHONE = Object.freeze({ width: 390, height: 844 });
const CPU_SLOWDOWN = 8;
const R2_ORIGIN = `https://${"0".repeat(31)}7.r2.cloudflarestorage.com`;
const QUADRANTS = Object.freeze({ red: [220, 30, 30], green: [30, 200, 60], blue: [30, 60, 220], yellow: [230, 210, 30] });

function drawPhoto(page, { width, height, type }) {
  return page.evaluate(async ({ width, height, type, quadrants }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    const paint = ([r, g, b], x, y) => { context.fillStyle = `rgb(${r} ${g} ${b})`; context.fillRect(x, y, width / 2, height / 2); };
    paint(quadrants.red, 0, 0);
    paint(quadrants.green, width / 2, 0);
    paint(quadrants.blue, 0, height / 2);
    paint(quadrants.yellow, width / 2, height / 2);
    const band = context.getImageData(width / 4, height / 4, width / 2, height / 2);
    let state = 765;
    for (let index = 0; index < band.data.length; index += 4) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      band.data[index] = state >>> 24;
      band.data[index + 1] = (state >>> 16) & 0xff;
      band.data[index + 2] = (state >>> 8) & 0xff;
    }
    context.putImageData(band, width / 4, height / 4);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.9));
    return [...new Uint8Array(await blob.arrayBuffer())];
  }, { width, height, type, quadrants: QUADRANTS }).then((bytes) => Buffer.from(bytes));
}

function near(actual, expected) {
  return expected.every((value, index) => Math.abs(actual[index] - value) <= 24) && actual[3] === 255;
}

function fakeUploadWindow(page, captured) {
  const routes = [];
  const add = async (pattern, handler) => { routes.push([pattern, handler]); await page.route(pattern, handler); };
  return {
    async open(userId) {
      await add("**/api/v1/organizations/*/uploads", async (route) => {
        const organizationId = decodeURIComponent(new URL(route.request().url()).pathname.split("/")[4]);
        const fileId = crypto.randomUUID();
        const scope = [organizationId, userId].map((id) => encodeURIComponent(encodeURIComponent(id)));
        captured.initialize = route.request().postDataJSON();
        await route.fulfill({ status: 201, json: {
          file_id: fileId,
          upload_url: `${R2_ORIGIN}/drive-bucket/private/${scope[0]}/${scope[1]}/${fileId}.png?X-Amz-Signature=${"a".repeat(64)}`,
          expires_at: new Date(Date.now() + 600_000).toISOString(),
        } });
      });
      await add(`${R2_ORIGIN}/**`, async (route) => {
        captured.put = { body: route.request().postDataBuffer(), contentType: route.request().headers()["content-type"] };
        await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, body: "" });
      });
      await add("**/api/v1/files/*/complete", async (route) => {
        const fileId = new URL(route.request().url()).pathname.split("/")[4];
        await route.fulfill({ status: 200, json: { file_id: fileId, status: "ready" } });
      });
    },
    async close() { for (const [pattern, handler] of routes.splice(0)) await page.unroute(pattern, handler); },
  };
}

async function chooseFile(page, file) {
  const started = Date.now();
  await page.locator("#image-upload-input").setInputFiles(file);
  return started;
}

export default async function imagePrepCameraPhoto({ page, step, login, signedInHome, account, options, expect }) {
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden で作った園ありの利用者が必要");
  expect(await login(user) === 200, "ログインできない");
  await signedInHome();
  await page.setViewportSize(PHONE);
  await page.goto("/image-prep");
  await page.getByRole("heading", { name: "画像を準備する", level: 1 }).waitFor();
  const session = await page.evaluate(async () => (await fetch("/api/auth/get-session", { credentials: "same-origin" })).json());
  const input = page.locator("#image-upload-input");
  const accept = await input.getAttribute("accept");
  expect(accept === "image/jpeg,image/png,.jpg,.jpeg,.png", `写真（JPEG）を選べる accept になっていない: ${accept}`);
  await page.getByText(/カメラで撮った写真（JPEG）かPNG/u).waitFor();
  await step("image-prep（スマホ幅 390px）› 説明「カメラで撮った写真（JPEG）かPNG」、ファイル選択は JPEG と PNG を受ける", { screen: "image-prep" });

  const stored = await drawPhoto(page, { width: 4032, height: 3024, type: "image/jpeg" });
  const photo = withCameraExif(stored, { orientation: 6 });
  expect(photo.includes(Buffer.from(EXIF_MARKERS.make)), "試験用の写真に撮影情報（EXIF）が入っていない");
  const started = await chooseFile(page, { name: "image.jpg", mimeType: "image/jpeg", buffer: photo });
  const sentSize = page.locator(".file-upload-selection").getByText("PNG・1536×2048px", { exact: true });
  await sentSize.waitFor({ timeout: 30_000 });
  const conversionMs = Date.now() - started;
  await page.getByText("PNGに変換しました。撮影した日時や場所などの写真の情報は送りません。", { exact: true }).waitFor();
  await step(`image-prep › iPhone のカメラ写真と同じ 4032×3024・向き「右に90度」・位置情報入りの JPEG（${(photo.length / 1024).toFixed(0)} KiB）を選ぶ → 縦長の PNG 1536×2048px に変換（${conversionMs}ms）、写真の情報は送らないと表示`, { screen: "image-prep" });

  const captured = {};
  const uploadWindow = fakeUploadWindow(page, captured);
  await uploadWindow.open(session.user.id);
  await page.getByRole("button", { name: "この園へアップロード", exact: true }).click();
  await page.getByText("アップロードが完了しました。AIにはまだ添付されていません。", { exact: true }).waitFor();
  const sent = captured.put?.body;
  expect(Buffer.isBuffer(sent), "送信した画像の本文を受け取れなかった");
  await validatePng(new Uint8Array(sent));
  const types = pngChunkTypes(sent);
  expect(types.join(",") === "IHDR,IDAT,IEND", `送った PNG に余分な chunk がある: ${types.join(",")}`);
  expect(captured.put.contentType === "image/png" && captured.initialize?.mime_type === "image/png" && captured.initialize?.filename === "image.png" && captured.initialize?.size_bytes === sent.length,
    `送信の申告が PNG と合わない: ${JSON.stringify(captured.initialize)} ${captured.put.contentType}`);
  expect(photo.includes(gpsLatitudeBytes()), "試験用の写真に位置情報が入っていない");
  for (const [label, marker] of [["EXIF の見出し", Buffer.from("Exif\0\0", "latin1")], ["機種名", Buffer.from(EXIF_MARKERS.make)], ["緯度", gpsLatitudeBytes()]]) {
    expect(!sent.includes(marker), `送った画像に撮影情報（${label}）が残っている`);
  }
  const decoded = decodeRgbaPng(sent);
  const corners = { "左上": [decoded.pixel(4, 4), QUADRANTS.blue], "右上": [decoded.pixel(decoded.width - 5, 4), QUADRANTS.red], "右下": [decoded.pixel(decoded.width - 5, decoded.height - 5), QUADRANTS.green], "左下": [decoded.pixel(4, decoded.height - 5), QUADRANTS.yellow] };
  for (const [corner, [actual, expected]] of Object.entries(corners)) expect(near(actual, expected), `向きを直した後の${corner}の色が違う: ${actual} / ${expected}`);
  await step(`image-prep › 「この園へアップロード」→ 完了。送った ${(sent.length / 1024).toFixed(0)} KiB の PNG はサーバーの検査（validatePng）を通り、chunk は IHDR・IDAT・IEND だけ、EXIF・位置情報なし、四隅の色で向きが正しい（R2 と API の受け口は合成）`, { screen: "image-prep" });
  await uploadWindow.close();

  await chooseFile(page, { name: "IMG_0002.HEIC", mimeType: "image/heic", buffer: Buffer.from("heic") });
  await page.getByRole("alert").filter({ hasText: "写真（JPEG）かPNGの画像を選んでください。" }).waitFor();
  expect(await page.getByRole("button", { name: "この園へアップロード", exact: true }).isDisabled(), "断った画像でアップロードできてしまう");
  await step("image-prep › HEIC のまま届いた画像を選ぶ → 「写真（JPEG）かPNGの画像を選んでください。」を表示し、アップロードできない", { screen: "image-prep" });

  await chooseFile(page, { name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]) });
  await page.getByRole("alert").filter({ hasText: "この画像を読み込めませんでした。" }).waitFor();
  await step("image-prep › 壊れた JPEG を選ぶ → 「この画像を読み込めませんでした。」を表示し、黙って失敗しない", { screen: "image-prep" });

  const screenshot = withChunkAfterHeader(await drawPhoto(page, { width: 1170, height: 2532, type: "image/png" }), "sRGB", Buffer.from([0]));
  await chooseFile(page, { name: "IMG_0003.PNG", mimeType: "image/png", buffer: screenshot });
  await page.locator(".file-upload-selection").getByText(/^PNG・946×2048px$/u).waitFor({ timeout: 30_000 });
  await page.getByText("PNGに変換しました。", { exact: false }).waitFor();
  await step("image-prep › 色の情報（sRGB chunk）入りの 1170×2532 の PNG（iPhone のスクリーンショットの形）を選ぶ → サーバーの形の PNG 946×2048px に作り直す", { screen: "image-prep" });

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_SLOWDOWN });
  try {
    const status = page.getByRole("status").filter({ hasText: "画像を確認しています…" });
    await chooseFile(page, { name: "image.jpg", mimeType: "image/jpeg", buffer: photo });
    await status.waitFor();
    const clickedAt = Date.now();
    await page.getByRole("button", { name: "処理を中止して選択を解除", exact: true }).click();
    await page.getByText("画像はまだ選択されていません。", { exact: true }).waitFor();
    const clearMs = Date.now() - clickedAt;
    expect(await status.count() === 0 && await page.locator(".file-upload-selection").count() === 0, "中止したのに変換中の表示か選択が残っている");
    await step(`image-prep（CPU ${CPU_SLOWDOWN}倍遅く）› 写真の変換中に「処理を中止して選択を解除」→ ${clearMs}ms で選択なしに戻り、変換中の表示が消える`, { screen: "image-prep" });

    await chooseFile(page, { name: "image.jpg", mimeType: "image/jpeg", buffer: photo });
    await status.waitFor();
    await chooseFile(page, { name: "IMG_0003.PNG", mimeType: "image/png", buffer: screenshot });
    await page.locator(".file-upload-selection").getByText(/^PNG・946×2048px$/u).waitFor({ timeout: 60_000 });
    await page.getByText("IMG_0003.PNG", { exact: true }).waitFor();
    expect(await page.getByText("PNG・1536×2048px", { exact: true }).count() === 0, "選び直す前の写真の結果が表示に残っている");
    await step(`image-prep（CPU ${CPU_SLOWDOWN}倍遅く）› 写真の変換中に別の PNG を選び直す → 後に選んだ画像（946×2048px）だけを表示し、前の写真の結果は出ない`, { screen: "image-prep" });
  } finally {
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    await cdp.detach();
  }
}
