import { matrixContextOptions, parseMatrixRow } from "./release-matrix.mjs";

export const DRIVE_DEVICES = Object.freeze({
  "iphone-6.9": Object.freeze({
    viewport: Object.freeze({ width: 440, height: 956 }),
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  }),
  "ipad-13": Object.freeze({
    viewport: Object.freeze({ width: 1032, height: 1376 }),
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  }),
});

export function parseDevice(value) {
  if (value === undefined) return null;
  if (typeof value !== "string" || !Object.hasOwn(DRIVE_DEVICES, value)) {
    throw new Error(`--device は ${Object.keys(DRIVE_DEVICES).join("・")} のどれか: ${value}`);
  }
  return { name: value, ...DRIVE_DEVICES[value] };
}

export function devicePixels(device) {
  return { width: device.viewport.width * device.deviceScaleFactor, height: device.viewport.height * device.deviceScaleFactor };
}

export function parseViewport(value) {
  if (value === undefined || value === true) return { width: 1280, height: 800 };
  const match = /^(\d{3,4})x(\d{3,4})$/u.exec(String(value));
  if (!match) throw new Error(`--viewport は 幅x高さ（例 320x640）で指定する: ${value}`);
  return { width: Number(match[1]), height: Number(match[2]) };
}

export function resolveScreen(options, loadDevices) {
  const device = parseDevice(options.device);
  const row = parseMatrixRow(options.matrix);
  if ([device, row, options.viewport].filter((value) => value !== null && value !== undefined).length > 1) throw new Error("--device・--matrix・--viewport はどれか1つだけ指定する。どれも画面の大きさを決める。");
  if (row !== null) return { browserName: row.browser, contextOptions: matrixContextOptions(row, loadDevices()), device: null, matrix: row.id };
  if (device !== null) return { browserName: "chromium", contextOptions: { viewport: { ...device.viewport }, deviceScaleFactor: device.deviceScaleFactor, isMobile: device.isMobile, hasTouch: device.hasTouch }, device: device.name, matrix: null };
  return { browserName: "chromium", contextOptions: { viewport: parseViewport(options.viewport) }, device: null, matrix: null };
}
