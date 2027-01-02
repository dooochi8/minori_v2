import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { explainResponseReadings, responseReaders } from "../scripts/response-readers.mjs";
import { NOT_RESPONSES, READ_IN_PLACE, RESPONSES } from "./helpers/response-readings.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const TABLE = { responses: RESPONSES, notResponses: NOT_RESPONSES, readInPlace: READ_IN_PLACE };
const FROM_A_NEWER_RELEASE = "value-from-a-newer-release";

const parentOf = (at) => at.slice(0, at.lastIndexOf("[]") + 2);
const holds = (found) => found !== null && found !== undefined && typeof found !== "object";

function placesAt(value, at) {
  let places = [{ value, keys: [] }];
  for (const segment of at.split(/\.|(?=\[\])/u).filter((part) => part !== "")) {
    places = places.flatMap((place) => segment === "[]"
      ? (Array.isArray(place.value) ? place.value : []).map((entry, index) => ({ value: entry, keys: [...place.keys, index] }))
      : [{ value: place.value?.[segment], keys: [...place.keys, segment] }]);
  }
  return places;
}

function changedAt(value, keys, change) {
  if (keys.length === 0) return change(value);
  const copy = JSON.parse(JSON.stringify(value));
  const holder = keys.slice(0, -1).reduce((current, key) => current[key], copy);
  const key = keys.at(-1);
  if (change === null) holder.splice(key, 1);
  else holder[key] = change(holder[key]);
  return copy;
}

function readAt(answer, at, keys) {
  return placesAt(answer, at).find((place) => place.keys.slice(0, -1).every((key, index) => key === keys[index]));
}

async function expectedReading(read, sample, policy, { position, at, keys }) {
  if (policy.entry) return read(sample);
  if (policy.shown !== undefined) {
    const answer = await read(sample);
    const place = placesAt(answer, policy.shownAt ?? position).find((candidate) => candidate.keys.every((key, index) => key === keys[index]));
    return changedAt(answer, place.keys, () => policy.shown);
  }
  const rowKeys = keys.slice(0, placesAt(sample, policy.row ?? parentOf(at))[0].keys.length);
  const row = rowKeys.reduce((value, key) => value[key], sample);
  const answer = await read(changedAt(sample, rowKeys, null));
  if (policy.report === undefined) return answer;
  return changedAt(answer, readAt(answer, policy.report.at, keys).keys, (before) => policy.report.after(before, row));
}

function withUnknownValue(sample, at, { entry, unknown = FROM_A_NEWER_RELEASE }) {
  if (entry) {
    const [list] = placesAt(sample, at.slice(0, -2));
    const added = typeof list.value[0] === "number" ? 45 : unknown;
    return { keys: list.keys, sent: changedAt(sample, list.keys, (entries) => [...entries, added]) };
  }
  const place = placesAt(sample, at).find(({ value: found }) => holds(found));
  assert.ok(place, `${at} の見本に、知っている値が入っている`);
  return { keys: place.keys, sent: changedAt(sample, place.keys, (known) => (typeof known === "number" ? 45 : unknown)) };
}

const FOUND = responseReaders({ root });

test("画面が読む応答は、知らない値の扱いを決めた表に全部ある", () => {
  assert.deepEqual(explainResponseReadings(FOUND, TABLE), []);
});

for (const [reader, { read, sample, alternatives = {}, closed = {} }] of Object.entries(RESPONSES)) {
  for (const [position, policy] of Object.entries(closed)) {
    if (policy.reading === "made-by-screen") continue;
    const name = `${reader.split("#")[1]} の ${position}`;
    test(`${name} が知らない値でも、決めたとおり${policy.reading === "skip" ? "残りを読む" : "読めなかったことにする"}`, async () => {
      assert.ok(read !== undefined && sample !== undefined, `${reader} に決まった一覧の値があるので、表に read（応答を読む関数）と sample（知っている値だけの応答）を書く`);
      const response = alternatives[position] ?? sample;
      assert.notEqual(await read(response), null, "知らない値のない見本は読める");
      const at = policy.at ?? position;
      const { keys, sent } = withUnknownValue(response, at, policy);
      const answer = await read(sent);
      if (policy.reading === "unreadable") {
        assert.equal(answer, null);
        return;
      }
      assert.deepEqual(answer, await expectedReading(read, response, policy, { position, at, keys }));
      assert.ok(!JSON.stringify(answer instanceof Set ? [...answer] : answer).includes(FROM_A_NEWER_RELEASE), "知らない値を画面へ渡さない");
    });
  }
}

const IMPORTS = `import { isRecord } from "@minori/contracts";
import { readBoundedJson } from "../bounded-json.js";
import { readOps, type OpsRequest } from "../ops/model.js";
type Plan = { readonly status: "open" | "closed" };
const LIMITS = { maxBytes: 10, tooLargeError: "A", missingBodyError: "B" };
`;

const ADDED_READINGS = {
  "#parsePlan は画面が使う読み取りだが、表にない（決まった一覧の値：status）": [`export function parsePlan(value: unknown): Plan | null {
  return isRecord(value) && (value.status === "open" || value.status === "closed") ? { status: value.status } : null;
}
export async function fetchPlan(response: Response) { return parsePlan(await readBoundedJson(response, LIMITS)); }`],
  "#plan は画面が使う読み取りだが、表にない（決まった一覧の値：status）": [
    `const readers = { plan(value: unknown): Plan | null { return isRecord(value) && value.status === "open" ? { status: value.status } : null; } };
export async function fetchPlan(response: Response) { return readers.plan(await readBoundedJson(response, LIMITS)); }`],
  "#fetchPlan（": [`export async function fetchPlan(response: Response): Promise<"open" | "closed"> {
  const body = await readBoundedJson(response, LIMITS);
  return typeof body === "object" && body !== null && "status" in body && body.status === "open" ? "open" : "closed";
}`, `export async function fetchPlan(response: Response) {
  const body = await readBoundedJson(response, LIMITS);
  return isRecord(body) && body.status === "open" ? "open" : "closed";
}`, `export async function fetchPlan(response: Response) {
  const body = await readBoundedJson(response, LIMITS);
  if (!isRecord(body)) return null;
  const { status } = body;
  return status === "open";
}`, `export function fetchPlan(request: OpsRequest) {
  return readOps("/plan", 10, (value) => isRecord(value) && value.status === "open" ? { status: value.status } : null, request);
}`, "export async function fetchPlan(response: Response) { return (await response.json()) as Plan; }",
  "export async function fetchPlan(response: Response) { const plan: Plan = await response.json(); return plan; }"],
  "#planLabel（": [`function planLabel(value: unknown): string { return isRecord(value) && value.status === "open" ? "公開中" : "終了"; }
export async function fetchPlan(response: Response) { return planLabel(await readBoundedJson(response, LIMITS)); }`, `function planLabel(body: Readonly<Record<string, unknown>>) { return body.status === "open" ? "公開中" : "終了"; }
export async function fetchPlan(response: Response) {
  const body = await readBoundedJson(response, LIMITS);
  return isRecord(body) ? planLabel(body) : null;
}`],
};

test("表にない応答の読み取りを足すと、どの書き方でも落ちる", () => {
  const added = Object.entries(ADDED_READINGS).flatMap(([finding, sources]) => sources.map((source, index) => ({ finding, source, file: `apps/client/app/newly-added/${finding.match(/\w+/u)[0]}-${index}.ts` })));
  const virtualFiles = new Map(added.map(({ file, source }) => [path.join(root, file), `${IMPORTS}${source}\n`]));
  const findings = explainResponseReadings(responseReaders({ root, virtualFiles }), TABLE);
  for (const { finding, source, file } of added) {
    assert.ok(findings.some((found) => found.startsWith(`${file}${finding}`)), `見つからない書き方：\n${source}\n見つかったもの：\n${findings.join("\n")}`);
  }
  assert.deepEqual(findings.filter((found) => !found.startsWith("apps/client/app/newly-added/")), []);
});

test("契約の側に、記録を受ける読み取りを足しても落ちる", () => {
  const contract = "packages/contracts/src/newly-added.ts";
  const findings = explainResponseReadings(responseReaders({ root, virtualFiles: new Map([
    [path.join(root, contract), `export function readPlanRecord(body: Readonly<Record<string, unknown>>): { readonly status: "open" } | null { return body.status === "open" ? { status: body.status } : null; }\n`],
    [path.join(root, "apps/client/app/newly-added/plan.ts"), `${IMPORTS}import { readPlanRecord } from "../../../../packages/contracts/src/newly-added";
export async function fetchPlan(response: Response) {
  const body = await readBoundedJson(response, LIMITS);
  return isRecord(body) ? readPlanRecord(body) : null;
}\n`],
  ]) }), TABLE);
  assert.equal(findings.length, 1, findings.join("\n"));
  assert.match(findings[0], /^packages\/contracts\/src\/newly-added\.ts#readPlanRecord は画面が使う読み取りだが、表にない（決まった一覧の値：status）/u);
});

test("表にある応答に、決まった一覧の値が増えると落ち、消えた行も残せない", () => {
  const [reader, { closed }] = Object.entries(RESPONSES).find(([name]) => name.endsWith("#decodeOrganizationUsage"));
  const { data_state: _removed, ...rest } = closed;
  const [added] = explainResponseReadings(FOUND, { ...TABLE, responses: { ...RESPONSES, [reader]: { closed: rest } } });
  assert.match(added, /decodeOrganizationUsage.*data_state.*決めていない/u);
  const stale = explainResponseReadings(FOUND, {
    responses: { ...RESPONSES, [reader]: { closed: { ...closed, plan: {} } }, "apps/client/app/gone.ts#parseGone": { closed: {} } },
    notResponses: new Map([...NOT_RESPONSES, ["apps/client/app/gone.ts#validateGone", "消えた関数"]]),
    readInPlace: new Map([...READ_IN_PLACE, ["apps/client/app/gone.ts#fetchGone", "消えた関数"]]),
  });
  assert.equal(stale.length, 4, stale.join("\n"));
});

test("どの行にも理由がある", () => {
  const reasons = [...Object.values(RESPONSES).flatMap(({ closed = {} }) => Object.values(closed).map(({ why }) => why)), ...NOT_RESPONSES.values(), ...READ_IN_PLACE.values()];
  assert.deepEqual(reasons.filter((why) => typeof why !== "string" || why.length < 10), []);
});
