import assert from "node:assert/strict";
import test from "node:test";
import { assertBrowserCrossOrigin, stopRuntime } from "./runtime-checks.mjs";

const source = "https://127.0.0.1:5991";
const observation = () => ({
  outcomes: { preflight: "fetch-rejected", get: "fetch-rejected" },
  requests: [
    { method: "POST", path: "/api/auth/session/activity", origin: source, cookiePresent: true, status: 403 },
    { method: "OPTIONS", path: "/api/auth/session/activity", origin: source, cookiePresent: false, status: 404 },
    { method: "GET", path: "/api/auth/get-session", origin: source, cookiePresent: true, status: 200 },
  ],
});

test("cross-origin成功判定はCookie付きGET200とJS拒否の両方を要求する", () => {
  assert.doesNotThrow(() => assertBrowserCrossOrigin(observation(), source));
  for (const status of [401, 403, 500]) {
    const value = observation();
    value.requests[2].status = status;
    assert.throws(() => assertBrowserCrossOrigin(value, source), { code: "ERR_ASSERTION" });
  }
  const missing = observation();
  missing.requests.pop();
  assert.throws(() => assertBrowserCrossOrigin(missing, source), { code: "ERR_ASSERTION" });
  for (const patch of [{ cookiePresent: false }, { origin: "null" }]) {
    const value = observation();
    Object.assign(value.requests[2], patch);
    assert.throws(() => assertBrowserCrossOrigin(value, source), { code: "ERR_ASSERTION" });
  }
});

test("動画終了失敗でもfixture停止を試行し、秘密messageなしで失敗を返す", async () => {
  const called = [];
  const result = await stopRuntime(
    async () => { called.push("browser"); throw new Error("synthetic-secret-not-for-report"); },
    async () => { called.push("fixture"); },
  );
  assert.deepEqual(called, ["browser", "fixture"]);
  assert.deepEqual(result, { browserRecordingFinalized: false, fixtureDisposed: true, errors: [{ operation: "browserRecordingFinalized", error: "Error" }] });
});

test("fixture終了失敗も成功へ昇格せず返す", async () => {
  const result = await stopRuntime(async () => {}, async () => { throw new Error("injected"); });
  assert.equal(result.browserRecordingFinalized, true);
  assert.equal(result.fixtureDisposed, false);
  assert.equal(result.errors.length, 1);
});

test("両終了処理が成功した場合だけエラーなしで返す", async () => {
  assert.deepEqual(await stopRuntime(async () => {}, async () => {}), { browserRecordingFinalized: true, fixtureDisposed: true, errors: [] });
});
