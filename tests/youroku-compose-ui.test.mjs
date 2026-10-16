import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [routes, home, yourokuRoute, components, model, manifest, contract] = await Promise.all([
  readFile(new URL("../apps/client/app/routes.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/home.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/youroku.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/youroku-compose/components.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/youroku-compose/model.ts", import.meta.url), "utf8"),
  readFile(new URL("../packages/contracts/src/feature-manifest.ts", import.meta.url), "utf8"),
  readFile(new URL("../packages/contracts/src/youroku.ts", import.meta.url), "utf8"),
]);

test("指導要録の独立routeとホーム導線を持つ", () => {
  assert.match(routes, /route\("ai\/youroku", "routes\/youroku\.tsx"\)/u);
  assert.match(home, /to=\{app\.href\}/u);
  assert.match(home, /入力画面を開く/u);
  assert.match(yourokuRoute, /AppFrame/u);
  assert.match(yourokuRoute, /GardenSelector/u);
});

test("指導要録の入力は学年・エピソード・任意の前年度記録を受け、生成を外部へ送らない", () => {
  for (const value of [
    "youroku-grade",
    "youroku-episode",
    "youroku-prior-record",
    "youroku-${field}",
    "YOUROKU_GRADES",
    "文案",
    "注意点",
    "修正候補",
    "未確認",
    "指導要録を生成（準備中）",
  ]) {
    assert.equal(components.includes(value), true, value);
  }
  assert.match(components, /disabled aria-disabled="true"/u);
  assert.match(components, /確認へ進む/u);
  assert.match(components, /個人情報の確認/u);
  assert.match(components, /確認して続ける/u);
  assert.match(components, /この機能はまだ公開されていません/u);
  assert.match(components, /生成は始まりません/u);
  assert.match(components, /人の確認前は下書きです/u);
  assert.match(components, /完成や提出済みにはしません/u);
  assert.doesNotMatch(components, /VersionSharePanel/u);
  assert.doesNotMatch(components, /fetch\(/u);
  assert.doesNotMatch(components, /localStorage|sessionStorage|indexedDB/u);
  assert.doesNotMatch(components, /600〜700|3段落/u);
  for (const grade of ["年少以前", "年少", "年中", "年長"]) {
    assert.equal(contract.includes(`"${grade}"`), true, grade);
  }
  const yourokuAt = manifest.indexOf('featureId: "youroku"');
  const yourokuManifest = manifest.slice(yourokuAt, manifest.indexOf("];", yourokuAt));
  assert.match(yourokuManifest, /runnable: false/u);
  assert.doesNotMatch(yourokuManifest, /runnable: true/u);
});

test("文案と校正の明示コピーは実状態を表示し、元出力を項目へ分割しない", () => {
  assert.match(components, /navigator\.clipboard\.writeText/u);
  assert.match(model, /kind: "success"/u);
  assert.match(model, /kind: "unsupported"/u);
  assert.match(model, /kind: "failed"/u);
  assert.doesNotMatch(components, /元出力/u);
  assert.doesNotMatch(components, /sourceRunId/u);
  const editAt = components.indexOf("id={`youroku-${field}`}");
  assert.equal(editAt > components.indexOf("確認へ進む"), true);
  assert.doesNotMatch(components.slice(editAt), /reduceYourokuCheck/u);
});

test("コピー境界は成功・空・非対応・拒否を区別し、非同期結果を捏造しない", async () => {
  const compiled = new URL("../apps/client/dist/types/app/youroku-compose/model.js", import.meta.url);
  const { copyYourokuText, createYourokuCopyController } = await import(compiled);
  const written = [];
  assert.deepEqual(await copyYourokuText("本文", async (value) => { written.push(value); }), { kind: "success" });
  assert.deepEqual(written, ["本文"]);
  assert.deepEqual(await copyYourokuText("  ", async () => undefined), { kind: "empty" });
  assert.deepEqual(await copyYourokuText("本文", undefined), { kind: "unsupported" });
  assert.deepEqual(await copyYourokuText("本文", async () => { throw new Error("denied"); }), { kind: "failed" });

  const controller = createYourokuCopyController();
  let release;
  const pending = controller.copy("先", () => new Promise((resolve) => { release = resolve; }));
  controller.invalidate();
  release();
  await pending.promise;
  assert.equal(controller.isCurrent(pending.attempt), false);
});
