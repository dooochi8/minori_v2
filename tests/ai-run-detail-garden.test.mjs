import assert from "node:assert/strict";
import test from "node:test";

import { resolveRunDetailGarden } from "../apps/client/dist/types/app/ai-results/detail-garden.js";

const himawari = { id: "org-himawari", name: "ひまわり園", role: "owner" };
const sakura = { id: "org-sakura", name: "さくら園", role: "member" };

test("園の指定がなく所属が1園なら、その園で詳細を開く", () => {
  assert.deepEqual(resolveRunDetailGarden([himawari], ""), { kind: "member", garden: himawari });
});

test("園の指定がなく所属が複数なら、どの園か分からないとして止める", () => {
  assert.deepEqual(resolveRunDetailGarden([himawari, sakura], ""), { kind: "unspecified" });
});

test("所属がないときに園の指定もなければ、どの園か分からないとして止める", () => {
  assert.deepEqual(resolveRunDetailGarden([], ""), { kind: "unspecified" });
});

test("指定した園に所属していれば、その園で開く", () => {
  assert.deepEqual(resolveRunDetailGarden([himawari, sakura], "org-sakura"), { kind: "member", garden: sakura });
});

test("所属していない園を指定したら、所属が1園でもその園へ置き換えない", () => {
  assert.deepEqual(resolveRunDetailGarden([himawari], "org-other"), { kind: "not_member" });
});
