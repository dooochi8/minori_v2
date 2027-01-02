import { isInsideNativeApp } from "./platform/native-app.js";

export function newerReleaseStep(insideNativeApp = isInsideNativeApp()): string {
  return insideNativeApp ? "アプリを新しくすると" : "ページを読み込み直すと";
}
