import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  CLIENT_ERROR_KINDS,
  CLIENT_ERROR_REPORT_PATH,
  CLIENT_ERROR_SCREENS,
  CLIENT_ERROR_SOURCES,
  CURRENT_CONSENT_VERSIONS as consents,
} from "@minori/contracts";

import { createApp } from "../dist/index.js";
import { jstDayStartEpochMs, purgeExpiredClientErrorCounts } from "../dist/domain/client-errors/store.js";
import { buildOpsOverview } from "../dist/domain/ops/overview-service.js";
import { runScheduledRetention } from "../dist/transport/retention/scheduled.js";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";

const origin = "http://minori.test";
const secret = "test-only-auth-secret-with-at-least-32-characters";
const password = "safe-test-password-786";
const DAY_MS = 86_400_000;
const NOW = Date.parse("2026-12-19T03:00:00.000Z");
const PERSONAL_TEXT = ["山田花子", "hanako786@example.test", "090-1234-5678", "さくら組のたろうくんが熱"];

async function createFixture(t, now = () => NOW) {
  const { database } = await createMigratedLocalStorage(t, "client-errors");
  const deliveries = [];
  const app = createApp({ sendVerificationEmail: async (delivery) => deliveries.push(delivery) }, { clientErrors: { now } });
  const bindings = {
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET: secret,
    AUTH_TRUSTED_ORIGIN: "http://localhost:5173",
    DB: database,
    FILES: {},
  };
  const call = (path, { body, cookie, requestOrigin = origin, method = body === undefined ? "GET" : "POST" } = {}) => {
    const headers = new Headers({ origin: requestOrigin });
    if (body !== undefined) headers.set("content-type", "application/json");
    if (cookie) headers.set("cookie", cookie);
    return app.request(new Request(`${origin}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    }), undefined, bindings);
  };
  return { call, database, deliveries };
}

async function signedIn(fixture, email) {
  assert.equal((await fixture.call("/api/auth/sign-up/email", { body: { name: "Error Teacher", email, password, consents } })).status, 202);
  const token = new URL(fixture.deliveries.at(-1).verificationUrl).searchParams.get("token");
  assert.equal((await fixture.call("/api/auth/verify-email", { body: { token, returnTo: "/login" } })).status, 200);
  const response = await fixture.call("/api/auth/sign-in/email", { body: { email, password } });
  assert.equal(response.status, 200);
  return response.headers.get("set-cookie").split(";")[0];
}

async function counts(database) {
  const { results } = await database.prepare(
    "SELECT day_start_ms, source, kind, screen, count FROM client_error_counts ORDER BY source, kind, screen",
  ).all();
  return results;
}

function report(fixture, cookie, body, options = {}) {
  return fixture.call(CLIENT_ERROR_REPORT_PATH, { cookie, body, ...options });
}

test("ログイン中の画面の予期しないエラーは、日本時間の日・起きた所・種類・画面ごとの件数としてだけ記録される", async (t) => {
  const fixture = await createFixture(t);
  const cookie = await signedIn(fixture, "count786@example.test");

  const first = await report(fixture, cookie, { source: "render", kind: "TypeError", screen: "mail" });
  assert.equal(first.status, 204);
  assert.equal(first.headers.get("cache-control"), "no-store");
  assert.equal((await report(fixture, cookie, { source: "render", kind: "TypeError", screen: "mail" })).status, 204);
  assert.equal((await report(fixture, cookie, { source: "unhandled_rejection", kind: "AbortError", screen: "run" })).status, 204);

  const dayStart = Date.parse("2026-12-18T15:00:00.000Z");
  assert.deepEqual(await counts(fixture.database), [
    { day_start_ms: dayStart, source: "render", kind: "TypeError", screen: "mail", count: 2 },
    { day_start_ms: dayStart, source: "unhandled_rejection", kind: "AbortError", screen: "run", count: 1 },
  ]);
  const columns = (await fixture.database.prepare("SELECT name FROM pragma_table_info('client_error_counts') ORDER BY cid").all()).results;
  assert.deepEqual(columns.map((column) => column.name), ["day_start_ms", "source", "kind", "screen", "count"], "利用者・園・文面の列を持たない");
});

test("文面・入力内容・個人情報を含む報告は形で拒否し、表にも出力にも残さない", async (t) => {
  const fixture = await createFixture(t);
  const cookie = await signedIn(fixture, "privacy786@example.test");
  const logged = [];
  for (const method of ["log", "info", "warn", "error"]) {
    t.mock.method(console, method, (...args) => logged.push(args.map(String).join(" ")));
  }

  const valid = { source: "window_error", kind: "TypeError", screen: "nurie" };
  const rejected = [
    { ...valid, message: PERSONAL_TEXT[0] },
    { ...valid, stack: `TypeError: ${PERSONAL_TEXT[3]}\n    at https://minori.test/ai/nurie` },
    { ...valid, kind: `TypeError: ${PERSONAL_TEXT[1]}` },
    { ...valid, screen: `/runs/${PERSONAL_TEXT[2]}` },
    { ...valid, screen: "/ai/nurie?draft=1" },
    { ...valid, source: PERSONAL_TEXT[3] },
    { ...valid, userId: "user-1" },
    { source: "window_error", kind: "TypeError" },
    [valid],
    `${JSON.stringify(valid).slice(0, -1)}, "padding": "${"x".repeat(300)}"}`,
    "not json",
  ];
  for (const body of rejected) {
    const response = await report(fixture, cookie, body);
    assert.equal(response.status, 400, JSON.stringify(body).slice(0, 80));
    assert.deepEqual(await response.json(), { code: "INVALID_CLIENT_ERROR_REPORT", message: "記録の形式を確認してください。" });
  }
  assert.deepEqual(await counts(fixture.database), []);

  const everything = JSON.stringify(await fixture.database.prepare("SELECT * FROM client_error_counts").all());
  const output = logged.join("\n");
  for (const text of PERSONAL_TEXT) {
    assert.ok(!everything.includes(text), `表に ${text} が残らない`);
    assert.ok(!output.includes(text), `ログに ${text} が出ない`);
  }
});

test("送信元が違う・ログインしていない・メール未確認のときは記録しない", async (t) => {
  const fixture = await createFixture(t);
  const cookie = await signedIn(fixture, "boundary786@example.test");
  const body = { source: "render", kind: "Error", screen: "home" };

  const foreign = await report(fixture, cookie, body, { requestOrigin: "https://attacker.example" });
  assert.equal(foreign.status, 403);
  assert.equal((await foreign.json()).code, "UNTRUSTED_ORIGIN");
  const anonymous = await report(fixture, undefined, body);
  assert.equal(anonymous.status, 401);
  assert.equal((await anonymous.json()).code, "VERIFIED_SESSION_REQUIRED");
  assert.equal((await fixture.call(CLIENT_ERROR_REPORT_PATH, { cookie, method: "GET" })).status, 404);

  assert.equal((await fixture.call("/api/auth/sign-up/email", {
    body: { name: "Unverified", email: "unverified786@example.test", password, consents },
  })).status, 202);
  const unverified = await fixture.call("/api/auth/sign-in/email", { body: { email: "unverified786@example.test", password } });
  const unverifiedCookie = unverified.headers.get("set-cookie")?.split(";")[0];
  assert.equal((await report(fixture, unverifiedCookie, body)).status, 401);

  assert.deepEqual(await counts(fixture.database), []);
});

test("規約への同意がまだの利用者の画面のエラーも数える（同意の画面で落ちても気付ける）", async (t) => {
  const fixture = await createFixture(t);
  const cookie = await signedIn(fixture, "consent786@example.test");
  await fixture.database.prepare("UPDATE consent_records SET withdrawn_at_ms = recorded_at_ms").run();
  assert.equal((await fixture.call("/api/v1/user-preferences/home-apps", { cookie })).status, 403, "ほかの API は同意の確認で止まる");

  assert.equal((await report(fixture, cookie, { source: "render", kind: "Error", screen: "settings" })).status, 204);
  assert.equal((await counts(fixture.database)).length, 1);
});

test("記録の表が使えないときは 503 を返し、内部の文面を返さない", async (t) => {
  const fixture = await createFixture(t);
  const cookie = await signedIn(fixture, "unavailable786@example.test");
  await fixture.database.prepare("DROP TABLE client_error_counts").run();

  const response = await report(fixture, cookie, { source: "render", kind: "Error", screen: "home" });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { code: "CLIENT_ERRORS_UNAVAILABLE", message: "エラーの記録を現在利用できません。" });
});

test("表の CHECK は契約の語をすべて受け、URL・文面・数字の入る値を拒む", async (t) => {
  const { database } = await createMigratedLocalStorage(t, "client-errors-check");
  const insert = (row) => database.prepare("INSERT INTO client_error_counts (day_start_ms, source, kind, screen, count) VALUES (?, ?, ?, ?, ?)")
    .bind(row.day_start_ms, row.source, row.kind, row.screen, row.count);
  const base = { day_start_ms: 0, source: "render", kind: "Error", screen: "home", count: 1 };
  const accepted = [
    ...CLIENT_ERROR_SOURCES.map((source) => ({ ...base, source, day_start_ms: 1 })),
    ...CLIENT_ERROR_KINDS.map((kind) => ({ ...base, kind, day_start_ms: 2 })),
    ...CLIENT_ERROR_SCREENS.map((screen) => ({ ...base, screen, day_start_ms: 3 })),
  ];
  await database.batch(accepted.map(insert));
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM client_error_counts").first()).count, accepted.length);

  for (const [column, value] of [
    ["source", "console"], ["kind", "TypeError: x"], ["kind", "Type Error"], ["kind", "x".repeat(33)], ["kind", ""],
    ["screen", "runs/abc"], ["screen", "/ai/mail"], ["screen", "run-1"], ["screen", "Home"], ["screen", PERSONAL_TEXT[1]], ["screen", ""],
    ["count", 0], ["day_start_ms", -1],
  ]) {
    await assert.rejects(insert({ ...base, day_start_ms: 9, [column]: value }).run(), /CHECK constraint failed/u, `${column}=${value}`);
  }

  const migration = await readFile(new URL("../../../packages/db/drizzle/0037_client-error-counts.sql", import.meta.url), "utf8");
  assert.ok(!/user_id|organization_id|message|stack|url/iu.test(migration), "利用者・園・文面・URL の列を作らない");
});

test("運営の概要に、今月の件数を画面・起きた所・種類ごとに合計して多い順に出す", async (t) => {
  const { database } = await createMigratedLocalStorage(t, "client-errors-overview");
  const thisMonth = jstDayStartEpochMs(NOW);
  const lastMonth = Date.parse("2026-11-30T15:00:00.000Z") - DAY_MS;
  await database.batch([
    database.prepare("INSERT INTO client_error_counts VALUES (?, 'render', 'TypeError', 'mail', 3)").bind(thisMonth),
    database.prepare("INSERT INTO client_error_counts VALUES (?, 'render', 'TypeError', 'mail', 4)").bind(thisMonth - DAY_MS),
    database.prepare("INSERT INTO client_error_counts VALUES (?, 'window_error', 'module_load', 'home', 2)").bind(thisMonth),
    database.prepare("INSERT INTO client_error_counts VALUES (?, 'render', 'Error', 'ops', 50)").bind(lastMonth),
  ]);

  const overview = await buildOpsOverview(database, "operator-a", NOW);
  assert.deepEqual(overview.client_errors, [
    { source: "render", kind: "TypeError", screen: "mail", count: 7 },
    { source: "window_error", kind: "module_load", screen: "home", count: 2 },
  ]);
  assert.equal(overview.client_errors_truncated, false);
  assert.equal(overview.skipped_rows, 0);
});

test("日本時間の0時で日が切り替わる", () => {
  assert.equal(jstDayStartEpochMs(Date.parse("2026-12-19T14:59:59.999Z")), Date.parse("2026-12-18T15:00:00.000Z"));
  assert.equal(jstDayStartEpochMs(Date.parse("2026-12-19T15:00:00.000Z")), Date.parse("2026-12-19T15:00:00.000Z"));
  assert.throws(() => jstDayStartEpochMs(Number.NaN), RangeError);
});

test("730日より前に終わった日の件数は毎時の定時処理で消し、再実行しても同じ状態になる", async (t) => {
  const { database } = await createMigratedLocalStorage(t, "client-errors-retention");
  const cutoff = NOW - 730 * DAY_MS;
  const ended = jstDayStartEpochMs(cutoff) - DAY_MS;
  const straddling = jstDayStartEpochMs(cutoff);
  const dayEndingAtCutoff = Date.parse("2024-12-19T15:00:00.000Z") - DAY_MS;
  const boundaryNow = dayEndingAtCutoff + DAY_MS + 730 * DAY_MS;
  await database.prepare("INSERT INTO client_error_counts VALUES (?, 'window_error', 'Error', 'home', 1)").bind(dayEndingAtCutoff).run();
  assert.deepEqual(await purgeExpiredClientErrorCounts(database, boundaryNow - 1), { clientErrorCounts: 0 }, "日の終わりが期限の1ms後なら残す");
  assert.deepEqual(await purgeExpiredClientErrorCounts(database, boundaryNow), { clientErrorCounts: 1 }, "日の終わりがちょうど期限なら消す");
  await database.batch([
    database.prepare("INSERT INTO client_error_counts VALUES (?, 'render', 'Error', 'home', 1)").bind(ended),
    database.prepare("INSERT INTO client_error_counts VALUES (?, 'render', 'Error', 'home', 1)").bind(straddling),
    database.prepare("INSERT INTO client_error_counts VALUES (?, 'render', 'Error', 'home', 1)").bind(jstDayStartEpochMs(NOW)),
  ]);

  assert.deepEqual(await purgeExpiredClientErrorCounts(database, NOW), { clientErrorCounts: 1 });
  assert.deepEqual(await purgeExpiredClientErrorCounts(database, NOW), { clientErrorCounts: 0 });
  const left = (await database.prepare("SELECT day_start_ms FROM client_error_counts ORDER BY day_start_ms").all()).results;
  assert.deepEqual(left.map((row) => row.day_start_ms), [straddling, jstDayStartEpochMs(NOW)]);
  await assert.rejects(purgeExpiredClientErrorCounts(database, NOW, 0), RangeError);
  await assert.rejects(purgeExpiredClientErrorCounts(database, Number.NaN), RangeError);

  await database.prepare("INSERT INTO client_error_counts VALUES (?, 'render', 'Error', 'home', 1)").bind(ended).run();
  t.mock.method(console, "info", () => undefined);
  await runScheduledRetention({ DB: database, FILES: {} }, NOW);
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM client_error_counts").first()).count, 2);
});
