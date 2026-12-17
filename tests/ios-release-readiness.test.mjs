import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

const APP_DIR = new URL("../apps/ios/ios/App/App/", import.meta.url);
const ICON_SET = new URL("Assets.xcassets/AppIcon.appiconset/", APP_DIR);
const SPLASH_SET = new URL("Assets.xcassets/Splash.imageset/", APP_DIR);
const CAPACITOR_DEFAULT_ICON_SHA256 = "29e4777e319de3ee5a52c3a8004ec19d0568414004257e36d7c94a077d71c93b";
const CAPACITOR_DEFAULT_SPLASH_SHA256 = "1b5002b74a5500e697298ced06ca2811ac33f2771f236f3c720ff23243890530";
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_COLOR_TYPE_RGB = 2;

function plistValue(plist, key) {
  const match = plist.match(new RegExp(`<key>${key}</key>\\s*<(true|false)/>|<key>${key}</key>\\s*<string>([^<]*)</string>`, "u"));
  if (match === null) return undefined;
  if (match[1] !== undefined) return match[1] === "true";
  return match[2];
}

function pngHeader(bytes) {
  assert.ok(bytes.subarray(0, 8).equals(PNG_SIGNATURE), "not a PNG");
  assert.equal(bytes.toString("latin1", 12, 16), "IHDR");
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), colorType: bytes.readUInt8(25) };
}

test("Info.plist declares exempt encryption so each TestFlight upload skips the export compliance question", () => {
  const plist = readFileSync(new URL("Info.plist", APP_DIR), "utf8");
  assert.equal(plistValue(plist, "ITSAppUsesNonExemptEncryption"), false);
});

test("Info.plist explains camera and photo saving that the web view's file input and image menu can trigger", () => {
  const plist = readFileSync(new URL("Info.plist", APP_DIR), "utf8");
  for (const key of ["NSCameraUsageDescription", "NSPhotoLibraryAddUsageDescription"]) {
    const description = plistValue(plist, key);
    assert.equal(typeof description, "string", `${key} is missing`);
    assert.ok(description.trim().length > 0, `${key} is empty`);
  }
});

const COLLECTED_DATA_PURPOSES = new Set([
  "NSPrivacyCollectedDataTypePurposeThirdPartyAdvertising",
  "NSPrivacyCollectedDataTypePurposeDeveloperAdvertising",
  "NSPrivacyCollectedDataTypePurposeAnalytics",
  "NSPrivacyCollectedDataTypePurposeProductPersonalization",
  "NSPrivacyCollectedDataTypePurposeAppFunctionality",
  "NSPrivacyCollectedDataTypePurposeOther",
]);

function collectedDataEntries(manifest) {
  const section = manifest.match(/<key>NSPrivacyCollectedDataTypes<\/key>\s*<array>([\s\S]*)<\/array>\s*<\/dict>\s*<\/plist>/u);
  assert.ok(section, "NSPrivacyCollectedDataTypes array is missing or not last");
  return [...section[1].matchAll(/<dict>([\s\S]*?)<\/dict>/gu)].map(([, entry]) => {
    const purposes = entry.match(/<key>NSPrivacyCollectedDataTypePurposes<\/key>\s*<array>([\s\S]*?)<\/array>/u);
    return {
      type: entry.match(/<key>NSPrivacyCollectedDataType<\/key>\s*<string>([^<]+)<\/string>/u)?.[1],
      linked: plistValue(entry, "NSPrivacyCollectedDataTypeLinked"),
      tracking: plistValue(entry, "NSPrivacyCollectedDataTypeTracking"),
      purposes: purposes === null ? undefined : [...purposes[1].matchAll(/<string>([^<]+)<\/string>/gu)].map((match) => match[1]),
    };
  });
}

test("privacy manifest declares no tracking, no required-reason APIs and the data the app collects", () => {
  const manifest = readFileSync(new URL("PrivacyInfo.xcprivacy", APP_DIR), "utf8");
  assert.equal(plistValue(manifest, "NSPrivacyTracking"), false);
  assert.match(manifest, /<key>NSPrivacyTrackingDomains<\/key>\s*<array\/>/u);
  assert.match(manifest, /<key>NSPrivacyAccessedAPITypes<\/key>\s*<array\/>/u);
  const entries = collectedDataEntries(manifest);
  assert.deepEqual(entries.map((entry) => entry.type).sort(), [
    "NSPrivacyCollectedDataTypeEmailAddress",
    "NSPrivacyCollectedDataTypeName",
    "NSPrivacyCollectedDataTypeOtherUserContent",
    "NSPrivacyCollectedDataTypePhotosorVideos",
    "NSPrivacyCollectedDataTypeProductInteraction",
    "NSPrivacyCollectedDataTypeUserID",
  ]);
  for (const entry of entries) {
    assert.equal(entry.linked, true, `${entry.type} must declare Linked`);
    assert.equal(entry.tracking, false, `${entry.type} must declare Tracking false`);
    assert.ok(entry.purposes !== undefined && entry.purposes.length > 0, `${entry.type} has no purposes`);
    for (const purpose of entry.purposes) assert.ok(COLLECTED_DATA_PURPOSES.has(purpose), `${entry.type} has unknown purpose ${purpose}`);
  }
});

test("privacy manifest check rejects an entry without purposes and a misspelled purpose", () => {
  const manifest = readFileSync(new URL("PrivacyInfo.xcprivacy", APP_DIR), "utf8");
  const misspelled = manifest.replace("PurposeAnalytics", "PurposeAnalytic");
  assert.ok(collectedDataEntries(misspelled).some((entry) => entry.purposes?.some((purpose) => !COLLECTED_DATA_PURPOSES.has(purpose))));
  const withoutPurposes = manifest.replace(/<key>NSPrivacyCollectedDataTypePurposes<\/key>\s*<array>[\s\S]*?<\/array>/u, "");
  assert.ok(collectedDataEntries(withoutPurposes).some((entry) => entry.purposes === undefined));
});

test("app icon is a 1024px opaque PNG that replaced the Capacitor default", () => {
  const contents = JSON.parse(readFileSync(new URL("Contents.json", ICON_SET), "utf8"));
  assert.equal(contents.images.length, 1);
  const [image] = contents.images;
  assert.equal(image.size, "1024x1024");
  const bytes = readFileSync(new URL(image.filename, ICON_SET));
  assert.deepEqual(pngHeader(bytes), { width: 1024, height: 1024, colorType: PNG_COLOR_TYPE_RGB });
  assert.notEqual(createHash("sha256").update(bytes).digest("hex"), CAPACITOR_DEFAULT_ICON_SHA256);
});

test("launch screen images replaced the Capacitor default logo", () => {
  const contents = JSON.parse(readFileSync(new URL("Contents.json", SPLASH_SET), "utf8"));
  assert.equal(contents.images.length, 3);
  for (const image of contents.images) {
    const bytes = readFileSync(new URL(image.filename, SPLASH_SET));
    assert.deepEqual(pngHeader(bytes), { width: 2732, height: 2732, colorType: PNG_COLOR_TYPE_RGB });
    assert.notEqual(createHash("sha256").update(bytes).digest("hex"), CAPACITOR_DEFAULT_SPLASH_SHA256);
  }
});
