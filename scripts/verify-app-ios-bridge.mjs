import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const fromIosApp = createRequire(new URL("../apps/ios/package.json", import.meta.url));
const bridgePath = fromIosApp.resolve("@capacitor/ios/Capacitor/Capacitor/assets/native-bridge.js");

export const IOS_WEBVIEW_BRIDGE_SOURCE = [
  "globalThis.prompt = () => 'false';",
  "globalThis.webkit = { messageHandlers: { bridge: { postMessage() {} } } };",
  readFileSync(bridgePath, "utf8"),
].join("\n");
