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
