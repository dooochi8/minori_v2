import assert from "node:assert/strict";
import test from "node:test";

import fc from "fast-check";

import {
  compareIosAppRelease,
  decideIosRelease,
  formatIosAppRelease,
  parseIosAppRelease,
  parseIosReleasePolicy,
} from "../packages/contracts/dist/ios-app-release.js";

const component = fc.integer({ min: 0, max: 999_999 });
const release = fc.record({
  version: fc.tuple(component, component, component),
  build: fc.integer({ min: 1, max: 999_999 }),
});

function headersOf(value) {
  return { version: value.version.join("."), build: String(value.build) };
}

function tupleOrder(left, right) {
  const a = [...left.version, left.build];
  const b = [...right.version, right.build];
  const index = a.findIndex((value, position) => value !== b[position]);
  return index === -1 ? 0 : a[index] < b[index] ? -1 : 1;
}

test("版の比較は version の3つの数と build の辞書順に一致し、反対称で推移的", () => {
  fc.assert(fc.property(release, release, release, (a, b, c) => {
    assert.equal(compareIosAppRelease(a, b), tupleOrder(a, b));
    assert.equal(compareIosAppRelease(a, b), -compareIosAppRelease(b, a) || 0);
    assert.equal(compareIosAppRelease(a, a), 0);
    if (compareIosAppRelease(a, b) <= 0 && compareIosAppRelease(b, c) <= 0) assert.ok(compareIosAppRelease(a, c) <= 0);
  }), { numRuns: 500 });
});

test("下限の書式は読み戻すと同じ版になる", () => {
  fc.assert(fc.property(release, (value) => {
    const policy = parseIosReleasePolicy(formatIosAppRelease(value));
    assert.equal(policy.kind, "minimum");
    assert.equal(compareIosAppRelease(policy.minimum, value), 0);
  }), { numRuns: 300 });
});

test("下限以上の版だけを通し、下限より古い版はすべて止める", () => {
  fc.assert(fc.property(release, release, (minimum, client) => {
    const expected = compareIosAppRelease(client, minimum) >= 0 ? "allowed" : "update_required";
    assert.equal(decideIosRelease(minimum, headersOf(client)), expected);
  }), { numRuns: 500 });
});

test("版なし（Web）はどの下限でも通す", () => {
  fc.assert(fc.property(release, (minimum) => {
    assert.equal(decideIosRelease(minimum, { version: null, build: null }), "allowed");
  }));
});

test("見出しが片方だけ・数字でないときは、どの下限でも止める", () => {
  const malformed = fc.string().filter((value) => !/^(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){0,2}$/u.test(value));
  fc.assert(fc.property(release, malformed, (minimum, version) => {
    assert.equal(decideIosRelease(minimum, { version, build: "1" }), "update_required");
    assert.equal(decideIosRelease(minimum, { version: "9.9.9", build: null }), "update_required");
    assert.equal(decideIosRelease(minimum, { version: null, build: "999999" }), "update_required");
  }), { numRuns: 300 });
});

test("version は1〜3個の数で、書かない位は0として比べる", () => {
  assert.deepEqual(parseIosAppRelease("1", "3"), { version: [1, 0, 0], build: 3 });
  assert.deepEqual(parseIosAppRelease("1.0", "3"), { version: [1, 0, 0], build: 3 });
  assert.equal(compareIosAppRelease(parseIosAppRelease("1", "3"), parseIosAppRelease("1.0.0", "3")), 0);
  assert.equal(formatIosAppRelease(parseIosAppRelease("1.2", "30")), "1.2.0 (30)");
});

test("下限の環境変数は未設定・空を unset、形の違う値を invalid にする", () => {
  assert.deepEqual(parseIosReleasePolicy(undefined), { kind: "unset" });
  assert.deepEqual(parseIosReleasePolicy(""), { kind: "unset" });
  assert.deepEqual(parseIosReleasePolicy("1.2 (30)"), { kind: "minimum", minimum: { version: [1, 2, 0], build: 30 } });
  for (const value of ["1.2", "1.2(30)", "1.2 (0)", " 1.2 (30)", "1.2 (30) ", "1.2.3.4 (1)", "1.2 (1000000)", "a (1)"]) {
    assert.deepEqual(parseIosReleasePolicy(value), { kind: "invalid" }, value);
  }
});
