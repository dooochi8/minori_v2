import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [routes, home, seisakuRoute, components, model, manifest, textResultModel] = await Promise.all([
  readFile(new URL("../apps/client/app/routes.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/home.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/seisaku.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/seisaku-compose/components.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/seisaku-compose/model.ts", import.meta.url), "utf8"),
  readFile(new URL("../packages/contracts/src/feature-manifest.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/text-result/model.ts", import.meta.url), "utf8"),
]);

test("製作レシピの独立routeとホーム導線を持つ", () => {
  assert.match(routes, /route\("ai\/seisaku", "routes\/seisaku\.tsx"\)/u);
  assert.match(home, /to=\{app\.href\}/u);
  assert.match(home, /入力画面を開く/u);
  assert.match(seisakuRoute, /AppFrame/u);
  assert.match(seisakuRoute, /GardenSelector/u);
});

test("製作入力は素材・年齢・季節を受け、公開状態と確認に従い共通Runを利用する", () => {
  for (const value of [
    "seisaku-source-materials",
    "seisaku-target-age",
    "seisaku-season",
    "seisaku-${field}",
    "OUTPUT_LABELS = TEXT_FIELD_LABELS.seisaku",
    "製作レシピを生成",
  ]) {
    assert.equal(components.includes(value), true, value);
  }
  const seisakuLabels = textResultModel.slice(textResultModel.indexOf("seisaku: {"), textResultModel.indexOf("youroku: {"));
  for (const label of ["タイトル", "材料", "準備", "手順", "時間", "ねらい", "安全注意", "遊び方", "アレンジ"]) {
    assert.equal(seisakuLabels.includes(`"${label}"`), true, label);
  }
  assert.match(components, /disabled=\{!canGenerate\}/u);
  assert.match(components, /useTextGeneration\(\{ featureId: "seisaku"/u);
  assert.match(seisakuRoute, /useTextRunGardenChoice\(gardens, params, location\)/u);
  assert.match(components, /確認へ進む/u);
  assert.match(components, /個人情報の確認/u);
  assert.match(components, /確認して続ける/u);
  assert.match(components, /この機能はまだ公開されていません/u);
  assert.match(components, /生成は始まりません/u);
  assert.doesNotMatch(components, /VersionSharePanel/u);
  assert.doesNotMatch(components, /fetch\(/u);
  assert.doesNotMatch(components, /localStorage|sessionStorage|indexedDB/u);
  const seisakuManifest = manifest.slice(manifest.indexOf('featureId: "seisaku"'), manifest.indexOf('featureId: "nurie"'));
  assert.match(seisakuManifest, /runnable: false/u);
  assert.doesNotMatch(seisakuManifest, /runnable: true/u);
});

test("生成前の手動入力と生成後の認可済み保存部品を分け、原文を保持する", () => {
  assert.match(components, /navigator\.clipboard\.writeText/u);
  assert.match(model, /kind: "success"/u);
  assert.match(model, /kind: "unsupported"/u);
  assert.match(model, /kind: "failed"/u);
  assert.match(components, /AIが生成した原文（9項目）/u);
  assert.match(components, /PersistentTextEditor target=\{target\}/u);
  assert.match(components, /copyFields=\{SEISAKU_OUTPUT_FIELDS\}/u);
  assert.match(components, /if \(state.target !== target\) return;/u);
  assert.doesNotMatch(components, /createDraft\(|\.save\(|\.share\(/u);
  const editAt = components.indexOf("id={`seisaku-${field}`}");
  assert.equal(editAt > components.indexOf("確認へ進む"), true);
  assert.doesNotMatch(components.slice(editAt), /reduceSeisakuCheck/u);
});

test("コピー境界は成功・空・非対応・拒否を区別し、非同期結果を捏造しない", async () => {
  const compiled = new URL("../apps/client/dist/types/app/seisaku-compose/model.js", import.meta.url);
  const { copySeisakuText, createSeisakuCopyController } = await import(compiled);
  const written = [];
  assert.deepEqual(await copySeisakuText("本文", async (value) => { written.push(value); }), { kind: "success" });
  assert.deepEqual(written, ["本文"]);
  assert.deepEqual(await copySeisakuText("  ", async () => undefined), { kind: "empty" });
  assert.deepEqual(await copySeisakuText("本文", undefined), { kind: "unsupported" });
  assert.deepEqual(await copySeisakuText("本文", async () => { throw new Error("denied"); }), { kind: "failed" });

  const controller = createSeisakuCopyController();
  let release;
  const pending = controller.copy("先", () => new Promise((resolve) => { release = resolve; }));
  controller.invalidate();
  release();
  await pending.promise;
  assert.equal(controller.isCurrent(pending.attempt), false);
});


test("受付不明は元callbackで確認し、初回manualと親editorを表示したまま同期lockする", () => {
  assert.match(components, /const hideContent = accessDenied;/u);
  assert.match(components, /const launching = handoff.kind === "pending"/u);
  assert.match(components, /受付状況を確認/u);
  assert.match(components, /await generation\.confirmUnknown\(\)/u);
  assert.doesNotMatch(components, /confirmUnknown\(\{/u);
  assert.match(components, /recoveryLock\.current = true/u);
  assert.match(components, /pending.activity !== "unknown" \|\| isNavigationLocked\(\)/u);
  assert.match(components, /begun.kind !== "pending" \|\| begun.attempt !== attempt/u);
  assert.match(components, /live.client !== begun.source.client/u);
  assert.match(components, /live.runId !== begun.source.runId/u);
  assert.match(components, /publishHandoff\(\{ type: "finished", attempt, result \}\)/u);
  assert.doesNotMatch(components, /type: "settled"/u);
  assert.match(components, /disabled=\{generation.busy \|\| launching\}/u);
});

test("本文のない受付不明は重複警告と取消可能なdialogで明示解除する", async () => {
  const navigation = await readFile(new URL("../apps/client/app/seisaku-compose/navigation-guard.tsx", import.meta.url), "utf8");
  assert.match(components, /generation.unknownRecovery === "discard"/u);
  assert.match(components, /if \(generation.discardUnknown\(\)\)/u);
  assert.match(components, /解除前の状態を保持しています/u);
  assert.match(navigation, /前回の生成が受付済みだった場合、次の生成で重複して実行されることがあります/u);
  assert.match(navigation, /解除せず戻る/u);
  assert.match(navigation, /解除する/u);
  assert.match(navigation, /if \(hasInput \|\| isNavigationLocked\(\)\)/u);
  assert.match(navigation, /else if \(pendingGardenId !== null\) \{\s+if \(isNavigationLocked\(\)\) return/u);
});
