export const APP_STORE_DEVICES = Object.freeze({
  "iphone-6.9": Object.freeze({
    label: "iPhone 6.9インチ（Dynamic Island の大きい画面）",
    viewport: Object.freeze({ width: 440, height: 956 }),
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  }),
  "ipad-13": Object.freeze({
    label: "iPad 13インチ",
    viewport: Object.freeze({ width: 1032, height: 1376 }),
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  }),
});

export const APP_STORE_ACCEPTED_PIXELS = Object.freeze({
  "iphone-6.9": Object.freeze([
    Object.freeze({ width: 1320, height: 2868 }),
    Object.freeze({ width: 1290, height: 2796 }),
    Object.freeze({ width: 1260, height: 2736 }),
  ]),
  "ipad-13": Object.freeze([
    Object.freeze({ width: 2064, height: 2752 }),
    Object.freeze({ width: 2048, height: 2732 }),
  ]),
});

export const APP_STORE_MAX_SCREENSHOTS = 10;

export function parseDevice(value) {
  if (value === undefined) return null;
  if (typeof value !== "string" || !Object.hasOwn(APP_STORE_DEVICES, value)) {
    throw new Error(`--device は ${Object.keys(APP_STORE_DEVICES).join("・")} のどれか: ${value}`);
  }
  return { name: value, ...APP_STORE_DEVICES[value] };
}

export function devicePixels(device) {
  return { width: device.viewport.width * device.deviceScaleFactor, height: device.viewport.height * device.deviceScaleFactor };
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const COLOR_TYPES_WITH_ALPHA = new Set([4, 6]);

export function inspectPng(buffer) {
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error("PNG ではない");
  const chunks = [];
  let offset = 8;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("latin1", offset + 4, offset + 8);
    chunks.push(type);
    offset += 12 + length;
    if (type === "IEND") break;
  }
  if (chunks[0] !== "IHDR") throw new Error("PNG の先頭の chunk が IHDR でない");
  if (chunks.at(-1) !== "IEND") throw new Error("PNG が IEND で終わっていない");
  const colorType = buffer[25];
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
    colorType,
    transparent: COLOR_TYPES_WITH_ALPHA.has(colorType) || chunks.includes("tRNS"),
  };
}

export function appStoreScreenshotProblems(buffer, deviceName) {
  const accepted = APP_STORE_ACCEPTED_PIXELS[deviceName];
  if (accepted === undefined) return [`App Store の画面写真の大きさが決まっていない端末: ${deviceName}`];
  let png;
  try {
    png = inspectPng(buffer);
  } catch (error) {
    return [error.message];
  }
  const problems = [];
  if (!accepted.some((size) => size.width === png.width && size.height === png.height)) {
    problems.push(`${png.width}×${png.height} は ${deviceName} の受け付ける大きさ（${accepted.map((size) => `${size.width}×${size.height}`).join("、")}）でない`);
  }
  if (png.transparent) problems.push("透過（アルファチャンネルか tRNS）がある。App Store は透過を受け付けない");
  return problems;
}

const EMAIL_PATTERN = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;
const EXAMPLE_DOMAIN_PATTERN = /(?:^|\.)(?:example\.(?:com|net|org)|example|invalid|test)$/u;

export function nonExampleEmails(text) {
  return [...new Set(String(text).match(EMAIL_PATTERN) ?? [])].filter((address) => !EXAMPLE_DOMAIN_PATTERN.test(address.split("@")[1].toLowerCase()));
}
