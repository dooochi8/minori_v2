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

function expectedReading(read, sample, { row, count, shown, shownAt, entry }, { position, at, keys }) {
  if (entry) return read(sample);
  if (shown !== undefined) {
    const places = placesAt(sample, shownAt ?? at);
    const place = places.find((candidate) => candidate.keys.every((key, index) => key === keys[index])) ?? { keys: [] };
    return Promise.resolve(read(sample)).then((answer) => changedAt(answer, place.keys, () => shown));
  }
  const rowAt = row ?? parentOf(at ?? position);
  const depth = placesAt(sample, rowAt)[0].keys.length;
  const without = changedAt(sample, keys.slice(0, depth), null);
  return Promise.resolve(read(without)).then((answer) => (count === undefined ? answer : { ...answer, [count]: answer[count] + 1 }));
}

function withUnknownValue(sample, at, { entry, value = FROM_A_NEWER_RELEASE }) {
  if (entry) {
    const [list] = placesAt(sample, at.slice(0, -2));
    const unknown = typeof list.value[0] === "number" ? 45 : value;
    return { keys: list.keys, sent: list.keys.length === 0 ? [...sample, unknown] : changedAt(sample, list.keys, (entries) => [...entries, unknown]) };
  }
  const place = placesAt(sample, at).find(({ value: found }) => holds(found));
  assert.ok(place, `${at} の見本に、知っている値が入っている`);
  return { keys: place.keys, sent: changedAt(sample, place.keys, (known) => (typeof known === "number" ? 45 : value)) };
}

test("画面が読む応答は、知らない値の扱いを決めた表に全部ある", () => {
  assert.deepEqual(explainResponseReadings(responseReaders({ root }), TABLE), []);
});

for (const [reader, { read, sample, alternatives = {}, closed = {} }] of Object.entries(RESPONSES)) {
  for (const [position, policy] of Object.entries(closed)) {
    if (policy.reading === "made-by-screen") continue;
    const name = `${reader.split("#")[1]} の ${position}`;
    test(`${name} が知らない値でも、決めたとおり${policy.reading === "skip" ? "残りを読む" : "読めなかったことにする"}`, async () => {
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

const SCREEN = path.join(root, "apps/client/app/newly-added/model.ts");

function findingsWith(source) {
  return explainResponseReadings(responseReaders({ root, virtualFiles: new Map([[SCREEN, source]]) }), TABLE);
}

test("表にない応答の読み取りを足すと落ちる", () => {
  const findings = findingsWith(`type Plan = { readonly status: "open" | "closed" };
export function parsePlan(value: unknown): Plan | null {
  return typeof value === "object" && value !== null && "status" in value && (value.status === "open" || value.status === "closed") ? { status: value.status } : null;
}
export async function fetchPlan(response: Response) { return parsePlan(await response.json()); }
`);
  assert.equal(findings.length, 1, findings.join("\n"));
  assert.match(findings[0], /newly-added\/model\.ts#parsePlan.*表にない.*status/u);
});

test("読み取りの関数を作らず、その場で応答を読んでも落ちる", () => {
  const findings = findingsWith(`export async function fetchPlan(response: Response): Promise<"open" | "closed"> {
  const body: unknown = await response.json();
  return typeof body === "object" && body !== null && "status" in body && body.status === "open" ? "open" : "closed";
}
`);
  assert.equal(findings.length, 1, findings.join("\n"));
  assert.match(findings[0], /newly-added\/model\.ts#fetchPlan.*その場で/u);
});

test("表にある応答に、決まった一覧の値が増えると落ち、消えた行も残せない", () => {
  const found = responseReaders({ root });
  const [reader, { closed }] = Object.entries(RESPONSES).find(([name]) => name.endsWith("#decodeOrganizationUsage"));
  const { data_state: _removed, ...rest } = closed;
  const [added] = explainResponseReadings(found, { ...TABLE, responses: { ...RESPONSES, [reader]: { closed: rest } } });
  assert.match(added, /decodeOrganizationUsage.*data_state.*決めていない/u);
  const stale = explainResponseReadings(found, {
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
