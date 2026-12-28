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
import {
  CLIENT_ERROR_REPORT_LIMIT,
  jstDayStartEpochMs,
  purgeExpiredClientErrorCounts,
  purgeExpiredClientErrorReportLimits,
  recordClientErrorWithinLimit,
} from "../dist/domain/client-errors/store.js";
import { buildOpsOverview } from "../dist/domain/ops/overview-service.js";
import { runScheduledRetention } from "../dist/transport/retention/scheduled.js";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";
import { nextSourceAddress } from "./helpers/source-address.mjs";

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
    const headers = new Headers({ origin: requestOrigin, "cf-connecting-ip": nextSourceAddress() });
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

const { limit: REPORT_LIMIT, windowMs: REPORT_WINDOW_MS } = CLIENT_ERROR_REPORT_LIMIT;
const WINDOW_START = Date.parse("2026-12-19T03:00:00.000Z");

function movableClock(start) {
  let current = start;
  return { now: () => current, set: (value) => { current = value; } };
}

async function totalCount(database) {
  return (await database.prepare("SELECT COALESCE(SUM(count), 0) AS total FROM client_error_counts").first()).total;
}

async function limitRows(database) {
  return (await database.prepare("SELECT * FROM client_error_report_limits ORDER BY window_start_ms").all()).results;
}

test("同じ利用者から1時間に上限を超えて送られた分は 429 で断り、件数を増やさない", async (t) => {
  const clock = movableClock(WINDOW_START);
  const fixture = await createFixture(t, clock.now);
  const cookie = await signedIn(fixture, "flood792@example.test");
  const body = { source: "render", kind: "TypeError", screen: "mail" };

  for (let sent = 1; sent <= REPORT_LIMIT; sent += 1) {
    assert.equal((await report(fixture, cookie, body)).status, 204, `${sent}件目は上限内`);
  }
  assert.equal(await totalCount(fixture.database), REPORT_LIMIT);

  clock.set(WINDOW_START + 15 * 60 * 1000);
  const refused = await report(fixture, cookie, body);
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get("cache-control"), "no-store");
  assert.equal(refused.headers.get("retry-after"), String(45 * 60), "時間帯の終わりまでの秒数を返す");
  assert.deepEqual(await refused.json(), { code: "CLIENT_ERRORS_RATE_LIMITED", message: "しばらく待ってから送ってください。" });
  for (const other of [{ ...body, screen: "home" }, { source: "window_error", kind: "Error", screen: "run" }]) {
    assert.equal((await report(fixture, cookie, other)).status, 429, "画面や種類を変えても同じ上限で数える");
  }
  assert.equal(await totalCount(fixture.database), REPORT_LIMIT, "断った送信は記録に入らない");
  assert.deepEqual((await limitRows(fixture.database)).map((row) => row.request_count), [REPORT_LIMIT + 1], "超過の回数は上限+1 で止まる");

  clock.set(WINDOW_START + REPORT_WINDOW_MS - 1);
  const last = await report(fixture, cookie, body);
  assert.equal(last.status, 429, "時間帯の最後の1msも断る");
  assert.equal(last.headers.get("retry-after"), "1");
  clock.set(WINDOW_START + REPORT_WINDOW_MS);
  assert.equal((await report(fixture, cookie, body)).status, 204, "次の時間帯はまた記録する");
  assert.equal(await totalCount(fixture.database), REPORT_LIMIT + 1);
  assert.deepEqual((await limitRows(fixture.database)).map(({ window_start_ms, request_count }) => ({ window_start_ms, request_count })),
    [{ window_start_ms: WINDOW_START + REPORT_WINDOW_MS, request_count: 1 }], "次の時間帯は1から数え直す");
});

test("上限は1時間に30回で、毎時0分（日本時間でも0分）で区切る", () => {
  assert.deepEqual(CLIENT_ERROR_REPORT_LIMIT, { limit: 30, windowMs: 60 * 60 * 1000 });
});

test("時計が戻って前の時間帯の時刻で届いた送信は、回数が少なくても断り、Retry-After は1時間を超えない", async (t) => {
  const clock = movableClock(WINDOW_START + REPORT_WINDOW_MS);
  const fixture = await createFixture(t, clock.now);
  const cookie = await signedIn(fixture, "skew792@example.test");
  const body = { source: "render", kind: "Error", screen: "home" };
  assert.equal((await report(fixture, cookie, body)).status, 204);
  const before = await limitRows(fixture.database);

  clock.set(WINDOW_START + REPORT_WINDOW_MS - 5);
  const refused = await report(fixture, cookie, body);
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get("retry-after"), String(REPORT_WINDOW_MS / 1000));
  assert.equal(await totalCount(fixture.database), 1, "戻った時刻の送信は件数に入れない");
  assert.deepEqual(await limitRows(fixture.database), before, "先の時間帯の回数を書き換えない");
});

test("上限は利用者ごとに数え、ほかの利用者の送信は止めない", async (t) => {
  const fixture = await createFixture(t, () => WINDOW_START);
  const flooding = await signedIn(fixture, "noisy792@example.test");
  const quiet = await signedIn(fixture, "quiet792@example.test");
  const body = { source: "unhandled_rejection", kind: "AbortError", screen: "run" };

  for (let sent = 0; sent <= REPORT_LIMIT; sent += 1) await report(fixture, flooding, body);
  assert.equal((await report(fixture, flooding, body)).status, 429);
  assert.equal((await report(fixture, quiet, body)).status, 204);
  assert.equal((await report(fixture, quiet, { ...body, screen: "runs" })).status, 204);
  assert.equal(await totalCount(fixture.database), REPORT_LIMIT + 2);
});

test("同時に上限より多く送られても、記録されるのは上限の件数だけ", async (t) => {
  const fixture = await createFixture(t, () => WINDOW_START);
  const cookie = await signedIn(fixture, "burst792@example.test");
  const sent = REPORT_LIMIT + 15;

  const statuses = await Promise.all(Array.from({ length: sent }, (_, index) =>
    report(fixture, cookie, { source: "render", kind: "Error", screen: CLIENT_ERROR_SCREENS[index % CLIENT_ERROR_SCREENS.length] })
      .then((response) => response.status)));
  assert.equal(statuses.filter((status) => status === 204).length, REPORT_LIMIT);
  assert.equal(statuses.filter((status) => status === 429).length, sent - REPORT_LIMIT);
  assert.equal(await totalCount(fixture.database), REPORT_LIMIT);
});

test("形の誤った送信は上限を使わず、回数の表にも利用者の ID を残さない", async (t) => {
  const fixture = await createFixture(t, () => WINDOW_START);
  const cookie = await signedIn(fixture, "shape792@example.test");
  for (let sent = 0; sent < REPORT_LIMIT + 5; sent += 1) {
    assert.equal((await report(fixture, cookie, { source: "render", kind: "Error", screen: "/ai/mail" })).status, 400);
  }
  assert.deepEqual(await limitRows(fixture.database), []);
  assert.equal((await report(fixture, cookie, { source: "render", kind: "Error", screen: "mail" })).status, 204);

  const rows = await limitRows(fixture.database);
  assert.equal(rows.length, 1);
  assert.match(rows[0].reporter_hash, /^[0-9a-f]{64}$/u);
  assert.deepEqual(Object.keys(rows[0]), ["reporter_hash", "window_start_ms", "request_count"]);
  const user = await fixture.database.prepare("SELECT id, email FROM user WHERE email = 'shape792@example.test'").first();
  const stored = JSON.stringify(rows);
  assert.ok(!stored.includes(user.id) && !stored.includes(user.email), "利用者 ID とメールを残さない");
  const columns = (await fixture.database.prepare("SELECT name FROM pragma_table_info('client_error_report_limits') ORDER BY cid").all()).results;
  assert.deepEqual(columns.map((column) => column.name), ["reporter_hash", "window_start_ms", "request_count"], "利用者・園の列を持たない");
});

test("鍵が短いときや時刻が不正なときは記録せずに失敗する", async (t) => {
  const { database } = await createMigratedLocalStorage(t, "client-error-limits-key");
  const input = { report: { source: "render", kind: "Error", screen: "home" }, userId: "user-792", secret, nowEpochMs: WINDOW_START };
  await assert.rejects(recordClientErrorWithinLimit(database, { ...input, secret: "x".repeat(31) }), /CLIENT_ERROR_REPORTER_KEY_UNAVAILABLE/u);
  await assert.rejects(recordClientErrorWithinLimit(database, { ...input, userId: "" }), /CLIENT_ERROR_REPORTER_KEY_UNAVAILABLE/u);
  await assert.rejects(recordClientErrorWithinLimit(database, { ...input, nowEpochMs: Number.NaN }), RangeError);
  assert.deepEqual(await counts(database), []);
  assert.deepEqual(await limitRows(database), []);
  assert.deepEqual(await recordClientErrorWithinLimit(database, input), { recorded: true });
});

test("回数の表が使えないときは 503 を返し、件数も記録しない", async (t) => {
  const fixture = await createFixture(t, () => WINDOW_START);
  const cookie = await signedIn(fixture, "nolimit792@example.test");
  await fixture.database.prepare("DROP TABLE client_error_report_limits").run();

  const response = await report(fixture, cookie, { source: "render", kind: "Error", screen: "home" });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { code: "CLIENT_ERRORS_UNAVAILABLE", message: "エラーの記録を現在利用できません。" });
  assert.deepEqual(await counts(fixture.database), []);
});

test("終わった時間帯の回数は毎時の定時処理で消し、今の時間帯の回数は残す", async (t) => {
  const { database } = await createMigratedLocalStorage(t, "client-error-limits-retention");
  const hash = (digit) => digit.repeat(64);
  const insert = (reporter, windowStart, count) => database.prepare("INSERT INTO client_error_report_limits VALUES (?, ?, ?)").bind(reporter, windowStart, count);
  await database.batch([
    insert(hash("a"), WINDOW_START - 2 * REPORT_WINDOW_MS, 3),
    insert(hash("b"), WINDOW_START - REPORT_WINDOW_MS, REPORT_LIMIT + 1),
    insert(hash("c"), WINDOW_START, 1),
  ]);

  assert.deepEqual(await purgeExpiredClientErrorReportLimits(database, WINDOW_START - 1), { clientErrorReportLimits: 1 });
  assert.deepEqual(await purgeExpiredClientErrorReportLimits(database, WINDOW_START, 5), { clientErrorReportLimits: 1 });
  assert.deepEqual(await purgeExpiredClientErrorReportLimits(database, WINDOW_START), { clientErrorReportLimits: 0 }, "再実行しても同じ状態");
  assert.deepEqual((await limitRows(database)).map((row) => row.reporter_hash), [hash("c")]);
  await assert.rejects(purgeExpiredClientErrorReportLimits(database, WINDOW_START, 0), RangeError);
  await assert.rejects(purgeExpiredClientErrorReportLimits(database, Number.NaN), RangeError);

  await insert(hash("d"), WINDOW_START - REPORT_WINDOW_MS, 1).run();
  const logs = [];
  t.mock.method(console, "info", (line) => logs.push(JSON.parse(line)));
  await runScheduledRetention({ DB: database, FILES: {} }, WINDOW_START + 1);
  assert.deepEqual((await limitRows(database)).map((row) => row.reporter_hash), [hash("c")]);
  assert.deepEqual(logs.find((entry) => entry.event === "retention.client_error_report_limits"), {
    event: "retention.client_error_report_limits", clientErrorReportLimits: 1,
  });
});

test("回数の表の CHECK は 64桁の16進数の鍵と正の回数だけを受ける", async (t) => {
  const { database } = await createMigratedLocalStorage(t, "client-error-limits-check");
  const insert = (reporter, windowStart, count) => database.prepare("INSERT INTO client_error_report_limits VALUES (?, ?, ?)").bind(reporter, windowStart, count).run();
  await insert("0".repeat(64), 0, 1);
  for (const [reporter, windowStart, count] of [
    ["user-1", 0, 1], ["A".repeat(64), 0, 1], ["0".repeat(63), 0, 1], ["1".repeat(64), -1, 1], ["2".repeat(64), 0, 0], ["3".repeat(64), 1.5, 1],
  ]) {
    await assert.rejects(insert(reporter, windowStart, count), /CHECK constraint failed/u, `${reporter.slice(0, 8)} ${windowStart} ${count}`);
  }
});
