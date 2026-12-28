import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

import { Hono } from "hono";

import { createFuzzFixture, loadApiKnownFailures, routeCatalog, runApiFuzz } from "./helpers/api-fuzz.mjs";
import { productionReaders, runBodyReaderFuzz } from "./helpers/body-reader-fuzz.mjs";
import { fingerprint, loadKnownFailures, parseFingerprint, parseKnownFailures, valueShape } from "./helpers/fuzz-core.mjs";
import { assertLocalTarget } from "./helpers/fuzz-target.mjs";

const SMOKE_SEED = 20_261_215;
const SMOKE_HTTP_RUNS = 40;
const SMOKE_READER_RUNS = 300;
const AI_KEY_RUNS = 200;
const COST_LINES_RUNS = 80;
const CLI = new URL("../../../scripts/fuzz-api.mjs", import.meta.url);
const CONSENTS_ROUTE = { method: "POST", path: "/api/v1/consents" };

function summary(result) {
  const { observed, ...rest } = result;
  return JSON.stringify({ observedCount: observed.length, ...rest });
}

function rethrowingInvalidJson(reader) {
  return async (request, maxBytes) => {
    try {
      return await reader(request, maxBytes);
    } catch (error) {
      if (error instanceof Error && error.message === "AUTH_BODY_INVALID") throw new SyntaxError("broken reader");
      throw error;
    }
  };
}

const INVALID_UTF8_TYPE_ERRORS = ["readBoundedBody", "readBoundedJson"].map((reader) => ({
  fingerprint: `api ${reader};uncaught;body(invalid-utf8)`,
  detail: "決めたエラー以外を投げた: TypeError",
  issue: "HIRANO-721",
}));

function decodingFirst(reader) {
  return async (request, maxBytes) => {
    new TextDecoder("utf-8", { fatal: true }).decode(await request.clone().arrayBuffer());
    return reader(request, maxBytes);
  };
}

function runCli(args) {
  return spawnSync(process.execPath, [CLI.pathname, ...args], { encoding: "utf8" });
}

test("固定 seed の smoke は既知以外の失敗を出さず、同じ seed で同じ要求と応答の列になる", async (t) => {
  const known = await loadApiKnownFailures();
  const cleanup = (dispose) => t.after(dispose);
  const started = performance.now();
  const first = await runApiFuzz({ fixture: await createFuzzFixture({ cleanup }), runs: SMOKE_HTTP_RUNS, seed: SMOKE_SEED, known });
  t.diagnostic(`smoke http ${SMOKE_HTTP_RUNS} runs: ${Math.round(performance.now() - started)} ms`);
  const second = await runApiFuzz({ fixture: await createFuzzFixture({ cleanup }), runs: SMOKE_HTTP_RUNS, seed: SMOKE_SEED, known });
  assert.equal(first.ok, true, summary(first));
  assert.equal(first.observed.length, SMOKE_HTTP_RUNS);
  assert.deepEqual(second.observed, first.observed);
  assert.deepEqual(second.known, first.known);
  assert.ok(new Set(first.observed.map((entry) => entry.split(" ").at(-1))).size > 1, first.observed.join("\n"));
});

test("T-KEY-01 園の API キーの4ルートは、登録・確かめ直し・削除・取得の成功まで届き、どの要求でも失敗を出さない", async (t) => {
  const routes = routeCatalog().filter(({ path }) => path.includes("/ai-keys"));
  const known = await loadApiKnownFailures();
  const result = await runApiFuzz({ fixture: await createFuzzFixture({ cleanup: (dispose) => t.after(dispose) }), runs: AI_KEY_RUNS, seed: SMOKE_SEED, routes, known });
  assert.equal(result.ok, true, summary(result));
  const counts = Object.fromEntries(routes.map(({ method, path }) => {
    const target = `${method} ${path.replace(/:([A-Za-z0-9_]+)/gu, "{$1}")} 200`;
    return [target, result.observed.filter((entry) => entry === target).length];
  }));
  t.diagnostic(JSON.stringify(counts));
  assert.equal(routes.length, 4);
  for (const [target, count] of Object.entries(counts)) assert.ok(count > 0, `${target} に一度も届かない`);
});

test("T-COST-01 園の月の額の変更は、成功・範囲外・版の食い違いのどれにも届き、どの要求でも失敗を出さない", async (t) => {
  const routes = routeCatalog().filter(({ path }) => path.endsWith("/cost-lines"));
  const known = await loadApiKnownFailures();
  const result = await runApiFuzz({ fixture: await createFuzzFixture({ cleanup: (dispose) => t.after(dispose) }), runs: COST_LINES_RUNS, seed: SMOKE_SEED, routes, known });
  assert.equal(result.ok, true, summary(result));
  assert.equal(routes.length, 1);
  const statuses = new Set(result.observed.map((entry) => entry.split(" ").at(-1)));
  for (const status of ["200", "400", "401", "409"]) assert.ok(statuses.has(status), `${status} に一度も届かない: ${[...statuses].join(", ")}`);
});

test("本文読み取りの smoke は既知の行だけに当たり、同じ seed で同じ結果になる", async (t) => {
  const known = await loadApiKnownFailures();
  const started = performance.now();
  const first = await runBodyReaderFuzz({ runs: SMOKE_READER_RUNS, seed: SMOKE_SEED, known });
  t.diagnostic(`smoke reader ${SMOKE_READER_RUNS} runs: ${Math.round(performance.now() - started)} ms`);
  const second = await runBodyReaderFuzz({ runs: SMOKE_READER_RUNS, seed: SMOKE_SEED, known });
  assert.equal(first.ok, true, summary(first));
  assert.deepEqual(second, first);
  const readerRows = [...known.values()].filter((entry) => /^api readBounded(?:Body|Json);/u.test(entry.fingerprint));
  assert.deepEqual(
    first.known.map((entry) => entry.fingerprint).sort(),
    readerRows.map((entry) => entry.fingerprint).sort(),
    "本文読み取りの既知の行が smoke で出ない。直したイシューなら api-fuzz-known.json から行を消す",
  );
});

test("JSON の誤りを決めたエラーにせず投げる壊れた reader を uncaught として最小の反例まで縮め、seed と path で再生する", async () => {
  const readers = { ...productionReaders, readBoundedJson: rethrowingInvalidJson(productionReaders.readBoundedJson) };
  const known = await loadApiKnownFailures();
  const result = await runBodyReaderFuzz({ runs: SMOKE_READER_RUNS, seed: SMOKE_SEED, readers, known });
  assert.equal(result.ok, false);
  assert.equal(result.token, "uncaught");
  assert.equal(result.detail, "決めたエラー以外を投げた: SyntaxError");
  assert.equal(result.fingerprint, "api readBoundedJson;uncaught;body(invalid-json)");
  const replay = await runBodyReaderFuzz({ runs: SMOKE_READER_RUNS, seed: result.seed, path: result.path, readers, known });
  assert.equal(replay.fingerprint, result.fingerprint);
  assert.equal(replay.input, result.input);
});

test("既知の一覧は対象と入力形と detail まで一致した失敗だけを通し、同じ関数の別の失敗は止める", async () => {
  const known = parseKnownFailures(INVALID_UTF8_TYPE_ERRORS);
  const strict = { readBoundedBody: decodingFirst(productionReaders.readBoundedBody), readBoundedJson: decodingFirst(productionReaders.readBoundedJson) };
  const tolerated = await runBodyReaderFuzz({ runs: SMOKE_READER_RUNS, seed: SMOKE_SEED, readers: strict, known });
  assert.equal(tolerated.ok, true, summary(tolerated));
  assert.deepEqual(
    tolerated.known.map((entry) => entry.fingerprint).sort(),
    INVALID_UTF8_TYPE_ERRORS.map((entry) => entry.fingerprint).sort(),
  );

  const alwaysTypeError = async () => {
    throw new TypeError("always");
  };
  const result = await runBodyReaderFuzz({ runs: SMOKE_READER_RUNS, seed: SMOKE_SEED, readers: { readBoundedBody: alwaysTypeError, readBoundedJson: alwaysTypeError }, known });
  assert.equal(result.ok, false);
  assert.equal(result.token, "uncaught");
  assert.notEqual(result.fingerprint.split(";").at(-1), "body(invalid-utf8)");
});

test("本文なしで JSON 必須ルートを壊した版をファザーが 5xx として検出し、seed と path で同じ反例を再生する", async (t) => {
  const breakConsents = (app) => {
    const broken = new Hono();
    broken.post(CONSENTS_ROUTE.path, async (context) => context.json(await context.req.json(), 201));
    broken.onError((error, context) => context.json({ code: "BROKEN_FOR_TEST", message: error.name }, 500));
    broken.route("/", app);
    return broken;
  };
  const fixture = await createFuzzFixture({ cleanup: (dispose) => t.after(dispose), wrapApp: breakConsents });
  const result = await runApiFuzz({ fixture, runs: 30, seed: SMOKE_SEED, routes: [CONSENTS_ROUTE] });
  assert.equal(result.ok, false);
  assert.equal(result.token, "5xx");
  assert.match(result.fingerprint, /^api POST \/api\/v1\/consents;5xx;body\((?:missing|string\(empty\)|invalid-json)\)$/u);
  assert.doesNotMatch(result.input, /fuzz-only-auth-secret|fuzz-only-fixture-password/u);
  const replay = await runApiFuzz({ fixture, runs: 30, seed: result.seed, path: result.path, routes: [CONSENTS_ROUTE] });
  assert.equal(replay.fingerprint, result.fingerprint);
});

test("ローカル以外の実行先を実行前に拒否する", () => {
  for (const target of ["http://localhost:8787", "http://127.0.0.1:8787/api", "https://[::1]:8443"]) {
    assert.ok(assertLocalTarget(target) instanceof URL, target);
  }
  for (const target of [
    "https://minori.example.com",
    "http://localhost.example.com",
    "http://127.0.0.1.nip.io",
    "http://user:pass@localhost:8787",
    "ftp://localhost",
    "http://10.0.0.1",
    "localhost:8787",
  ]) {
    assert.throws(() => assertLocalTarget(target), /ローカル|URL ではない/u, target);
  }
  const cli = runCli(["--target", "https://minori.example.com", "--runs", "1"]);
  assert.equal(cli.status, 2, cli.stderr);
  assert.match(cli.stderr, /ローカル（localhost・127\.0\.0\.1・\[::1\]）以外へ送らない: https:\/\/minori\.example\.com/u);
  assert.equal(cli.stdout, "");
});

test("CLI は何も回さない指定と、再生に足りない指定を終了コード 2 で断る", () => {
  const cases = [
    [["--path", "1:2"], /--path は --seed と --only を一緒に指定する/u],
    [["--only", "reader", "--target", "http://localhost:8787"], /--only reader と一緒に指定しない/u],
    [["--runs", "0"], /--runs は1以上の整数にする/u],
  ];
  for (const [args, message] of cases) {
    const cli = runCli(args);
    assert.equal(cli.status, 2, args.join(" "));
    assert.match(cli.stderr, message);
  }
});

test("既知の失敗の一覧はイシュー ID・detail・入力形のない行を拒否する", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "api-fuzz-known-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "known.json");
  const cases = [
    [{ fingerprint: "api GET /api/health;5xx;body(missing)", detail: "status 500" }, /イシュー ID がない/u],
    [{ fingerprint: "api GET /api/health;5xx;body(missing)", issue: "HIRANO-1" }, /detail がない/u],
    [{ fingerprint: "api GET /api/health;5xx", detail: "status 500", issue: "HIRANO-1" }, /<接頭辞> <対象>;<トークン>;<入力形>/u],
  ];
  for (const [entry, message] of cases) {
    await writeFile(file, JSON.stringify([entry]));
    await assert.rejects(loadKnownFailures(pathToFileURL(file)), message);
  }
});

test("fingerprint は fuzzing.md の区分で入力形を正規化し、表にないトークンを断る", () => {
  assert.equal(valueShape({ password: "", email: "a".repeat(65), age: 1.5, n: -1, z: 0, ok: true, list: [], items: [1], none: null, ctl: "a\u0007" }),
    "{age:number(fraction),ctl:string(control),email:string(long),items:array(n),list:array(empty),n:number(negative),none:null,ok:boolean,password:string(empty),z:number(zero)}");
  assert.equal(valueShape(3), "number(positive)");
  assert.equal(valueShape("あ".repeat(64)), "string(short)");
  assert.equal(fingerprint({ prefix: "api", target: "POST /api/v1/consents", token: "5xx", input: "body(missing)" }), "api POST /api/v1/consents;5xx;body(missing)");
  assert.throws(() => fingerprint({ prefix: "api", target: "GET /", token: "crash", input: "-" }), /表にないトークン/u);
  assert.throws(() => fingerprint({ prefix: "web", target: "GET /", token: "5xx", input: "-" }), /接頭辞は api・prop・ui/u);
  assert.deepEqual(parseFingerprint("ui home;off-map;-"), { prefix: "ui", target: "home", token: "off-map", input: "-" });
  assert.deepEqual(parseFingerprint("prop tests/ai-run-property.test.mjs;invariant;-").target, "tests/ai-run-property.test.mjs");
  for (const broken of ["api GET /;5xx", "api GET /;5xx; ", "api GET /;5xx;a\nb", "apiGET;5xx;-", "api GET /;5xx;-;extra", 3]) {
    assert.throws(() => parseFingerprint(broken), /<接頭辞> <対象>;<トークン>;<入力形>/u, String(broken));
  }
});

test("ルートの一覧は本番の createApp から作り、範囲の9ルーターを含む", () => {
  const routes = routeCatalog().map(({ method, path }) => `${method} ${path}`);
  for (const expected of [
    "POST /api/auth/sign-up/email",
    "GET /api/v1/organizations",
    "DELETE /api/v1/organizations/:organizationId/members/:membershipId",
    "POST /api/v1/organizations/:organizationId/invitations",
    "POST /api/v1/organizations/:organizationId/uploads",
    "POST /api/v1/organizations/:organizationId/ai-runs",
    "GET /api/v1/ai-runs/:runId",
    "GET /api/v1/organizations/:organizationId/usage",
    "PUT /api/v1/drafts/:draftId",
  ]) assert.ok(routes.includes(expected), expected);
  assert.ok(routes.every((route) => !route.includes("*")));
});
