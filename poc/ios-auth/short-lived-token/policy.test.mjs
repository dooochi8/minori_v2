import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { evaluateSyntheticRequest } from "./policy.mjs";

const fixtureUrl = new URL("./fixtures/cases.json", import.meta.url);
const storageUrl = new URL("./fixtures/storage-contract.json", import.meta.url);
const cases = JSON.parse(await readFile(fixtureUrl, "utf8"));

function clone(value) {
  return structuredClone(value);
}

function setPath(target, path, value) {
  const parts = path.split(".");
  const key = parts.pop();
  let cursor = target;
  for (const part of parts) cursor = cursor[part];
  cursor[key] = value;
}

function materialize(index, stack = new Set()) {
  assert(!stack.has(index), `fixture inheritance cycle at index ${index}`);
  stack.add(index);
  const current = cases[index];
  if (current.extends === undefined) return clone(current);

  const result = materialize(current.extends, stack);
  result.name = current.name;
  for (const [path, value] of Object.entries(current.patch ?? {})) {
    setPath(result, path, value);
  }
  result.expected = clone(current.expected);
  return result;
}

for (const [index, fixture] of cases.entries()) {
  test(fixture.name, () => {
    const input = materialize(index);
    assert.deepEqual(evaluateSyntheticRequest(input), input.expected);
  });
}

test("storage contract keeps long-lived credentials out of JavaScript", async () => {
  const contract = JSON.parse(await readFile(storageUrl, "utf8"));
  assert.equal(contract.longLivedCredential.persistence, "ios_keychain_this_device_only");
  assert.equal(contract.longLivedCredential.javascriptReadable, false);
  assert.equal(contract.shortLivedAccessToken.persistence, "none");
  assert.equal(contract.shortLivedAccessToken.memoryOnly, true);
  assert.equal(contract.shortLivedAccessToken.maxLifetimeSeconds, 900);
  assert(contract.forbiddenStores.includes("localStorage"));
  assert(contract.forbiddenStores.includes("IndexedDB"));
  assert(contract.forbiddenStores.includes("Capacitor Preferences"));
});
