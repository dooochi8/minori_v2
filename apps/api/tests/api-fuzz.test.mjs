import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { Hono } from "hono";

import {
  assertLocalTarget,
  createFuzzFixture,
  fingerprint,
  loadKnownFailures,
  productionReaders,
  routeCatalog,
  runApiFuzz,
  runBodyReaderFuzz,
  valueShape,
} from "./helpers/api-fuzz.mjs";

const SMOKE_SEED = 20_261_215;
const SMOKE_HTTP_RUNS = 40;
const SMOKE_READER_RUNS = 300;
const CLI = new URL("../../../scripts/fuzz-api.mjs", import.meta.url);
const CONSENTS_ROUTE = { method: "POST", path: "/api/v1/consents" };

function withoutObservations(result) {
  const { observed, ...rest } = result;
  return { observedCount: observed.length, ...rest };
}

test("固定 seed の smoke は既知以外の失敗を出さず、同じ seed で同じ要求と応答の列になる", async (t) => {
  const known = await loadKnownFailures();
  const started = performance.now();
  const first = await runApiFuzz({ fixture: await createFuzzFixture({ t }), runs: SMOKE_HTTP_RUNS, seed: SMOKE_SEED, known });
  t.diagnostic(`smoke ${SMOKE_HTTP_RUNS} runs: ${Math.round(performance.now() - started)} ms`);
  const second = await runApiFuzz({ fixture: await createFuzzFixture({ t }), runs: SMOKE_HTTP_RUNS, seed: SMOKE_SEED, known });
  assert.equal(first.ok, true, JSON.stringify(withoutObservations(first)));
  assert.equal(first.observed.length, SMOKE_HTTP_RUNS);
  assert.deepEqual(second.observed, first.observed);
  assert.deepEqual(second.known, first.known);
  assert.ok(new Set(first.observed.map((entry) => entry.split(" ").at(-1))).size > 1, first.observed.join("\n"));
});

test("本文読み取りの smoke は既知以外の失敗を出さず、同じ seed で同じ結果になる", async () => {
  const known = await loadKnownFailures();
  const first = await runBodyReaderFuzz({ runs: SMOKE_READER_RUNS, seed: SMOKE_SEED, known });
  const second = await runBodyReaderFuzz({ runs: SMOKE_READER_RUNS, seed: SMOKE_SEED, known });
  assert.equal(first.ok, true, JSON.stringify(withoutObservations(first)));
  assert.deepEqual(second, first);
});

test("既知の一覧がなければ、本文読み取りの不正な UTF-8 を uncaught として最小の反例まで縮める", async () => {
  const result = await runBodyReaderFuzz({ runs: SMOKE_READER_RUNS, seed: SMOKE_SEED });
  assert.equal(result.ok, false);
  assert.equal(result.token, "uncaught");
  assert.match(result.fingerprint, /^api readBounded(?:Body|Json);uncaught;body\(invalid-json\)$/u);
  const replay = await runBodyReaderFuzz({ runs: SMOKE_READER_RUNS, seed: result.seed, path: result.path });
  assert.equal(replay.fingerprint, result.fingerprint);
  assert.equal(replay.input, result.input);
});

test("JSON の誤りを握らずに投げる壊れた readBoundedJson を検出する", async () => {
  const brokenJson = async (request) => JSON.parse(await request.text());
  const result = await runBodyReaderFuzz({ runs: SMOKE_READER_RUNS, seed: SMOKE_SEED, readers: { ...productionReaders, readBoundedJson: brokenJson }, known: await loadKnownFailures() });
  assert.equal(result.ok, false);
  assert.match(result.fingerprint, /^api readBoundedJson;(?:uncaught|invariant);/u);
});

test("本文なしで JSON 必須ルートを壊した版をファザーが 5xx として検出し、seed と path で同じ反例を再生する", async (t) => {
  const breakConsents = (app) => {
    const broken = new Hono();
    broken.post(CONSENTS_ROUTE.path, async (context) => context.json(await context.req.json(), 201));
    broken.onError((error, context) => context.json({ code: "BROKEN_FOR_TEST", message: error.name }, 500));
    broken.route("/", app);
    return broken;
  };
  const fixture = await createFuzzFixture({ t, wrapApp: breakConsents });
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
    assert.equal(assertLocalTarget(target).hostname.length > 0, true, target);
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
  const started = performance.now();
  const cli = spawnSync(process.execPath, [CLI.pathname, "--target", "https://minori.example.com", "--runs", "1"], { encoding: "utf8" });
  assert.equal(cli.status, 2, cli.stderr);
  assert.match(cli.stderr, /ローカル（localhost・127\.0\.0\.1・\[::1\]）以外へ送らない: https:\/\/minori\.example\.com/u);
  assert.equal(cli.stdout, "");
  assert.ok(performance.now() - started < 5_000);
});

test("CLI は --path を seed と対象なしで受け付けない", () => {
  const cli = spawnSync(process.execPath, [CLI.pathname, "--path", "1:2"], { encoding: "utf8" });
  assert.equal(cli.status, 2);
  assert.match(cli.stderr, /--path は --seed と --only を一緒に指定する/u);
});

test("既知の失敗の一覧は対象とトークンだけを持ち、イシュー ID のない行を拒否する", async (t) => {
  const known = await loadKnownFailures();
  for (const [failure, issue] of known) {
    assert.match(failure, /^api \S.*;[a-z0-9-]+$/u);
    assert.match(issue, /^HIRANO-\d+$/u);
  }
  const directory = await mkdtemp(join(tmpdir(), "api-fuzz-known-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "known.json");
  await writeFile(file, JSON.stringify([{ failure: "api GET /api/health;5xx" }]));
  await assert.rejects(loadKnownFailures(new URL(`file://${file}`)), /イシュー ID がない/u);
  await writeFile(file, JSON.stringify([{ failure: "api GET /api/health;5xx;body(missing)", issue: "HIRANO-1" }]));
  await assert.rejects(loadKnownFailures(new URL(`file://${file}`)), /api <対象>;<トークン>/u);
});

test("fingerprint は fuzzing.md の区分で入力形を正規化し、キーを辞書順に並べる", () => {
  assert.equal(valueShape({ password: "", email: "a".repeat(65), age: 1.5, n: -1, z: 0, ok: true, list: [], items: [1], none: null, ctl: "a\u0007" }),
    "{age:number(fraction),ctl:string(control),email:string(long),items:array(n),list:array(empty),n:number(negative),none:null,ok:boolean,password:string(empty),z:number(zero)}");
  assert.equal(valueShape(3), "number(positive)");
  assert.equal(valueShape("あ".repeat(64)), "string(short)");
  assert.equal(fingerprint("POST /api/v1/consents", "5xx", "body(missing)"), "api POST /api/v1/consents;5xx;body(missing)");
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
