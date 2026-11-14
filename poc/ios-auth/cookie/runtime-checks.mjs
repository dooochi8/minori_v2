import assert from "node:assert/strict";

export function assertBrowserCrossOrigin({ requests, outcomes }, source) {
  assert.ok(requests.some((row) => row.method === "POST" && row.origin === source && row.cookiePresent && row.status === 403));
  assert.ok(requests.some((row) => row.method === "OPTIONS" && row.origin === source && !row.cookiePresent && row.status === 404));
  assert.ok(requests.some((row) => row.method === "GET" && row.path === "/api/auth/get-session" && row.origin === source && row.cookiePresent && row.status === 200));
  assert.equal(requests.filter((row) => row.method === "POST").length, 1, "preflight拒否後にJSON POSTは送信されない");
  assert.equal(outcomes.preflight, "fetch-rejected");
  assert.equal(outcomes.get, "fetch-rejected");
}

export async function stopRuntime(closeBrowserRecording, stopFixture) {
  const result = { browserRecordingFinalized: false, fixtureDisposed: false, errors: [] };
  for (const [name, stop] of [["browserRecordingFinalized", closeBrowserRecording], ["fixtureDisposed", stopFixture]]) {
    try {
      await stop();
      result[name] = true;
    } catch (error) {
      result.errors.push({ operation: name, error: error.name });
    }
  }
  return result;
}
