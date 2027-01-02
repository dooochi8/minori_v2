import { isInsideNativeApp } from "./platform/native-app.js";

export function newerReleaseStep(): string {
  return isInsideNativeApp() ? "アプリを新しくすると" : "ページを読み込み直すと";
}
