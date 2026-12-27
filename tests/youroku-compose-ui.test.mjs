import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const { textUnavailableCopy } = await import("../apps/client/dist/types/app/text-generation/copy.js");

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
  assert.match(home, /to=\{action\.href\}/u);
  assert.match(home, /入力画面を開く/u);
  assert.match(yourokuRoute, /AppFrame/u);
  assert.match(yourokuRoute, /GardenSelector/u);
});

test("指導要録の入力は3項目を受け、公開状態と確認を経て共通Runへ接続する", () => {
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
    "指導要録を生成",
  ]) {
    assert.equal(components.includes(value), true, value);
  }
  assert.match(components, /disabled=\{check\.phase !== "confirmed" \|\| !canGenerate\}/u);
  assert.match(components, /useTextGeneration/u);
  assert.match(components, /generation\.submit\(input, options\)/u);
  assert.match(components, /generation\.regenerate\(input, options\)/u);
  assert.match(components, /確認へ進む/u);
  assert.match(components, /<ComposePrivacyCheck\s+screen="youroku"/u);
  assert.match(components, /textUnavailableCopy\(generation\.availability\)\.heading/u);
  assert.match(components, /textUnavailableCopy\(generation\.availability\)\.lead/u);
  assert.equal(textUnavailableCopy("unpublished").heading, "この機能はまだ公開されていません");
  assert.equal(textUnavailableCopy("unpublished").lead, "現在は生成を開始できません。");
  assert.match(components, /人の確認前は下書きです/u);
  assert.match(components, /完成や提出済みにはしません/u);
  assert.doesNotMatch(components, /VersionSharePanel/u);
  assert.doesNotMatch(components, /fetch\(/u);
  assert.doesNotMatch(components, /localStorage|sessionStorage|webStorage\(|indexedDB/u);
  assert.doesNotMatch(components, /600〜700|3段落/u);
  for (const grade of ["年少以前", "年少", "年中", "年長"]) {
    assert.equal(contract.includes(`"${grade}"`), true, grade);
  }
  const yourokuAt = manifest.indexOf('featureId: "youroku"');
  const yourokuManifest = manifest.slice(yourokuAt, manifest.indexOf("];", yourokuAt));
  assert.match(yourokuManifest, /runnable: false/u);
  assert.doesNotMatch(yourokuManifest, /runnable: true/u);
});

test("文案と校正の明示コピーは実状態を表示し、型付き原文を編集と分ける", () => {
  assert.match(components, /navigator\.clipboard\.writeText/u);
  assert.match(model, /kind: "success"/u);
  assert.match(model, /kind: "unsupported"/u);
  assert.match(model, /kind: "failed"/u);
  assert.match(components, /元AI出力/u);
  assert.match(components, /現在の3欄を次の生成に引き継ぐ/u);
  assert.match(components, /PersistentTextEditor target=\{persistent.target\}/u);
  assert.match(components, /initialDraft: persistent.initialDraft/u);
  assert.match(components, /onChange=\{persistent.onChange\}/u);
  assert.match(components, /copyFields=\{YOUROKU_OUTPUT_FIELDS\}/u);
  assert.match(model, /decodeTextDraft\("youroku"/u);
  assert.match(yourokuRoute, /useTextRunGardenChoice\(gardens, params, location\)/u);
  assert.match(yourokuRoute, /userId=\{user\.id\}/u);
  assert.match(yourokuRoute, /next\.delete\("runId"\)/u);
  assert.match(yourokuRoute, /next\.delete\("organizationId"\)/u);
  const editAt = components.indexOf("id={`youroku-${field}`}");
  assert.equal(editAt > components.indexOf("確認へ進む"), true);
  const editField = components.slice(editAt, components.indexOf("/>", editAt));
  assert.match(editField, /updateDraft/u);
  assert.doesNotMatch(editField, /reduceYourokuCheck/u);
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
