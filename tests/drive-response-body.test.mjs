import assert from "node:assert/strict";
import test from "node:test";

import { describeHazard, pageResponseCheck, pageResponseHazards } from "../scripts/drive-response-body.mjs";
import { checkScenarios } from "../scripts/drive-scenario-check.mjs";

const lines = (...rows) => rows.join("\n");
const scenario = (...rows) => lines("export default async function scenario({ page, context, checks }) {", ...rows, "}");
const readLines = (text) => pageResponseHazards(text).map(({ line }) => line);
const located = (reads) => reads.map(({ line, method }) => ({ line, method }));

test("drive シナリオは waitForResponse・on(\"response\") で受けた応答の本文を読まない", async () => {
  const { files, problems } = await checkScenarios(pageResponseCheck);
  assert.ok(files > 0, "シナリオが1件も見つからない");
  assert.deepEqual(problems, []);
});

test("await した約束の json() を、行番号・原因・代わりの書き方つきで止める", () => {
  const reads = pageResponseHazards(scenario(
    "  const shared = page.waitForResponse((response) => response.url().endsWith(\"/shares\"));",
    "  await page.getByRole(\"button\", { name: \"共有\" }).click();",
    "  const response = await shared;",
    "  return response.json();",
  ));
  assert.deepEqual(located(reads), [{ line: 5, method: "json" }]);
  const message = describeHazard("scenarios/bad.mjs", reads[0]);
  assert.match(message, /^scenarios\/bad\.mjs:5 が .*\.json\(\) を読んでいる/u);
  assert.match(message, /navigated away from/u);
  assert.match(message, /response\.status\(\)/u);
  assert.match(message, /page\.evaluate 内の fetch/u);
  assert.match(message, /route\.fetch\(\)/u);
});

test("受けた応答の finished() を、時間切れがなく止まる理由と代わりの待ち方つきで止める（requestfinished 由来も区別しない）", () => {
  const reads = pageResponseHazards(scenario(
    "  const gardens = page.waitForResponse((response) => response.url().endsWith(\"/organizations\") && response.ok());",
    "  await page.getByRole(\"link\", { name: \"設定\" }).click();",
    "  await (await gardens).finished();",
    "  page.on(\"response\", (response) => response.finished());",
    "  const settled = async (pending) => { await (await pending).finished(); };",
    "  await settled(page.waitForResponse(\"**/organizations\"));",
    "  const request = await page.waitForRequest(\"**/organizations\");",
    "  await (await request.response()).finished();",
    "  page.on(\"requestfinished\", async (done) => { await (await done.response()).finished(); });",
  ));
  assert.deepEqual(located(reads), [4, 5, 6, 9, 10].map((line) => ({ line, method: "finished" })));
  const message = describeHazard("scenarios/bad.mjs", reads[0]);
  assert.match(message, /^scenarios\/bad\.mjs:4 が .*\.finished\(\) を待っている/u);
  assert.match(message, /requestfinished でだけ解決し、時間切れもない/u);
  assert.match(message, /画面に出る結果/u);
});

test("取得の完了を waitForEvent(\"requestfinished\") で待つ書き方を、CI で来なかった理由と代わりの待ち方つきで止める", () => {
  const reads = pageResponseHazards(scenario(
    "  const gardens = page.waitForEvent(\"requestfinished\", {",
    "    predicate: async (request) => request.url().endsWith(\"/organizations\") && (await request.response())?.ok() === true,",
    "  });",
    "  await page.getByRole(\"link\", { name: \"設定\" }).click();",
    "  await gardens;",
    "  await context.waitForEvent('requestfinished');",
    "  await Promise.race([page.waitForEvent((\"requestfinished\")), page.waitForEvent(\"requestfailed\")]);",
  ));
  assert.deepEqual(located(reads), [2, 7, 8].map((line) => ({ line, method: "waitForEvent" })));
  const message = describeHazard("scenarios/bad.mjs", reads[0]);
  assert.match(message, /^scenarios\/bad\.mjs:2 が page\.waitForEvent\("requestfinished"\) で取得の完了を待っている/u);
  assert.match(describeHazard("scenarios/bad.mjs", reads[1]), /^scenarios\/bad\.mjs:7 が context\.waitForEvent\("requestfinished"\) で取得の完了を/u);
  assert.match(message, /ERR_ABORTED/u);
  assert.match(message, /仕組みは未特定/u);
  assert.match(message, /aria-busy/u);
});

test("ナビの aria-busy を Locator で待つ書き方と、request・response・requestfailed の waitForEvent は止めない", () => {
  assert.deepEqual(pageResponseHazards(scenario(
    "  await page.getByRole(\"link\", { name: \"設定\" }).click();",
    "  await page.getByRole(\"navigation\").and(page.locator('[aria-busy=\"false\"]')).waitFor();",
    "  await page.waitForEvent(\"request\");",
    "  await page.waitForEvent(\"requestfailed\");",
    "  await page.waitForEvent(\"response\", (response) => response.status() === 200);",
  )), []);
});

test("text・body・文字列の添字・条件式・??・||・&&・後からの代入・waitForEvent でも止める", () => {
  assert.deepEqual(located(pageResponseHazards(scenario(
    "  const direct = await page.waitForResponse(\"**/usage\");",
    "  await direct.text();",
    "  await (await page.waitForResponse(\"**/usage\")).body();",
    "  await direct[\"json\"]();",
    "  const maybe = await (checks ? page.waitForResponse(\"**/session\") : null);",
    "  await maybe.json();",
    "  const fallback = await (checks.cached ?? page.waitForResponse(\"**/session\"));",
    "  await fallback.json();",
    "  const either = await (checks.cached || page.waitForResponse(\"**/session\"));",
    "  await either.json();",
    "  let later;",
    "  later = await page.waitForResponse(\"**/session\");",
    "  await later.json();",
    "  const event = await page.waitForEvent(\"response\");",
    "  await event.json();",
    "  const guarded = await (checks.ready && page.waitForResponse(\"**/session\"));",
    "  await guarded.json();",
    "  const preferred = await (page.waitForResponse(\"**/session\") ?? checks.cached);",
    "  await preferred.json();",
  ))), [
    { line: 3, method: "text" },
    { line: 4, method: "body" },
    { line: 5, method: "json" },
    { line: 7, method: "json" },
    { line: 9, method: "json" },
    { line: 11, method: "json" },
    { line: 14, method: "json" },
    { line: 16, method: "json" },
    { line: 18, method: "json" },
    { line: 20, method: "json" },
  ]);
});

test("on・once・addListener・prependListener の受け手、名前で渡した受け手、述語の引数も止める", () => {
  assert.deepEqual(readLines(lines(
    "async function onResponse(response) { await response.json(); }",
    "const onceResponse = async (response) => response.text();",
    "export default async function scenario({ page, context }) {",
    "  page.on(\"response\", async (response) => { await response.json(); });",
    "  page.once(\"response\", onceResponse);",
    "  context.addListener(\"response\", onResponse);",
    "  page.prependListener(\"response\", async (response) => response.body());",
    "  await page.waitForResponse(async (candidate) => (await candidate.json()).ok);",
    "  await page.waitForEvent(\"response\", async (candidate) => (await candidate.json()).ok);",
    "  await page.waitForEvent(\"response\", { predicate: async (candidate) => (await candidate.text()) !== \"\" });",
    "  const predicate = async (candidate) => (await candidate.body()).length > 0;",
    "  await page.waitForEvent(\"response\", { predicate });",
    "}",
  )), [1, 2, 4, 7, 8, 9, 10, 11]);
});

test("Promise.all の分割代入・race・then・catch・補助関数・配列への収集・request.response() を経ても止める", () => {
  assert.deepEqual(readLines(lines(
    "export default async function scenario({ page }) {",
    "  const history = await historyRequest(page);",
    "  await history.json();",
    "  await (await usageRequest(page)).text();",
    "  const [shared] = await Promise.all([page.waitForResponse(\"**/shares\"), page.click(\"button\")]);",
    "  await shared.json();",
    "  const first = await Promise.race([page.waitForResponse(\"**/a\"), page.waitForResponse(\"**/b\")]);",
    "  await first.json();",
    "  await page.waitForResponse(\"**/usage\").then((response) => response.json());",
    "  const kept = await page.waitForResponse(\"**/usage\").then((response) => response);",
    "  await kept.text();",
    "  const settled = await page.waitForResponse(\"**/usage\").catch(() => null);",
    "  await settled.json();",
    "  await readBody(await page.waitForResponse(\"**/usage\"));",
    "  const seen = [];",
    "  page.on(\"response\", (response) => seen.push(response));",
    "  await seen[0].json();",
    "  const chained = await page.waitForEvent(\"console\").then(() => page.waitForResponse(\"**/usage\"));",
    "  await chained.json();",
    "  const request = await page.waitForRequest(\"**/usage\");",
    "  await (await request.response()).json();",
    "}",
    "function historyRequest(page) {",
    "  return page.waitForResponse((response) => response.url().endsWith(\"/ai-runs\"));",
    "}",
    "async function readBody(response) {",
    "  return response.json();",
    "}",
    "const usageRequest = (page) => page.waitForResponse(\"**/usage\");",
  )), [3, 4, 6, 8, 9, 11, 13, 17, 19, 21, 27]);
});

test("Promise.all の2番目の要素・any・unshift・request イベントの受け手からの response() も止める", () => {
  assert.deepEqual(readLines(scenario(
    "  const [, second] = await Promise.all([page.click(\"button\"), page.waitForResponse(\"**/b\")]);",
    "  await second.json();",
    "  const winner = await Promise.any([page.waitForResponse(\"**/a\"), page.waitForResponse(\"**/b\")]);",
    "  await winner.text();",
    "  const seen = [];",
    "  page.on(\"response\", (response) => seen.unshift(response));",
    "  await seen[0].body();",
    "  page.on(\"requestfinished\", async (request) => { await (await request.response()).json(); });",
    "  const asked = await page.waitForEvent(\"request\");",
    "  await (await asked.response()).text();",
  )), [3, 5, 8, 9, 11]);
});

test("応答以外を混ぜた Promise.all・push・then、ほかの response()、自分を呼ぶ受け手は止めず、落ちない", () => {
  assert.deepEqual(pageResponseHazards(lines(
    "function response() { return { json: () => ({}) }; }",
    "function settle(value) { return value.then(settle); }",
    "export default async function scenario({ page, api }) {",
    "  const [shared, message] = await Promise.all([page.waitForResponse(\"**/shares\"), page.waitForEvent(\"console\")]);",
    "  message.text();",
    "  const [only] = await Promise.all([page.waitForEvent(\"console\")]);",
    "  only.text();",
    "  const raced = await Promise.race([page.waitForEvent(\"console\")]);",
    "  raced.text();",
    "  const messages = [];",
    "  page.on(\"console\", (entry) => messages.push(entry));",
    "  messages[0].text();",
    "  const echoed = await page.waitForEvent(\"console\").then((entry) => entry);",
    "  echoed.text();",
    "  await response().json();",
    "  await (await api.response()).json();",
    "  const looped = await page.waitForResponse(\"**/usage\").then(settle);",
    "  return { shared, looped };",
    "}",
  )), []);
});

test("page.evaluate 内の fetch・route.fetch()・status() だけ見る応答・別の名前の束縛・ほかのイベントは止めない", () => {
  assert.deepEqual(pageResponseHazards(lines(
    "function setup(page) {",
    "  const later = () => page.waitForResponse(\"**/later\");",
    "  return later.name;",
    "}",
    "export default async function scenario({ page }) {",
    "  page.on(\"console\", (message) => message.text());",
    "  page.on(\"response\", (response) => response.status());",
    "  const shared = page.waitForResponse(\"**/shares\");",
    "  await page.getByRole(\"button\", { name: \"共有\" }).click();",
    "  const status = (await shared).status();",
    "  const usage = await page.evaluate(async (path) => (await fetch(path)).json(), \"/usage\");",
    "  await page.route(\"**/features\", async (route) => {",
    "    const response = await route.fetch();",
    "    await route.fulfill({ response, json: await response.json() });",
    "  });",
    "  const logged = await page.waitForResponse(\"**/usage\").then(() => page.waitForEvent(\"console\"));",
    "  logged.text();",
    "  const label = await page.waitForResponse(\"**/usage\").then(String);",
    "  await (await setup(page)).text();",
    "  const text = await page.getByRole(\"status\").textContent();",
    "  return { status, usage, text, label };",
    "}",
  )), []);
});
