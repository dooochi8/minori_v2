import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const { textUnavailableCopy } = await import("../apps/client/dist/types/app/text-generation/copy.js");
const { YOUROKU, button, byId, findAll, open, passInputCheck, press, sent, submitForm, waitUntil } = await import("./helpers/text-compose-screen.mjs");

const [routes, home, components, model, manifest, contract] = await Promise.all([
  readFile(new URL("../apps/client/app/routes.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/home.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/youroku-compose/components.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/youroku-compose/model.ts", import.meta.url), "utf8"),
  readFile(new URL("../packages/contracts/src/feature-manifest.ts", import.meta.url), "utf8"),
  readFile(new URL("../packages/contracts/src/youroku.ts", import.meta.url), "utf8"),
]);

test("指導要録の独立routeとホーム導線を持つ", () => {
  assert.match(routes, /route\("ai\/youroku", "routes\/youroku\.tsx"\)/u);
  assert.match(home, /to=\{action\.href\}/u);
  assert.match(home, /入力画面を開く/u);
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
  assert.match(components, /canGenerate=\{check\.phase === "confirmed" && canGenerate\}/u);
  assert.match(components, /useTextGeneration/u);
  assert.match(components, /generation\.submit\(input, options\)/u);
  assert.match(components, /generation\.regenerate\(input, options\)/u);
  assert.match(components, /<ComposePrivacyCheck\s+screen="youroku"/u);
  assert.match(components, /\{unavailableCopy\.heading\}/u);
  assert.match(components, /\$\{unavailableCopy\.lead\}/u);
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
  assert.match(components, /元AI出力/u);
  assert.match(components, /現在の3欄を次の生成に引き継ぐ/u);
  assert.match(components, /PersistentTextEditor target=\{persistent.target\}/u);
  assert.match(components, /initialDraft: persistent.initialDraft/u);
  assert.match(components, /onChange=\{persistent.onChange\}/u);
  assert.match(components, /copyFields=\{YOUROKU_OUTPUT_FIELDS\}/u);
  assert.match(model, /decodeTextDraft\("youroku"/u);
  const editAt = components.indexOf("id={`youroku-${field}`}");
  assert.equal(editAt > components.indexOf("</ComposeInputCard>"), true);
  const editField = components.slice(editAt, components.indexOf("/>", editAt));
  assert.match(editField, /updateDraft/u);
  assert.doesNotMatch(editField, /reduceYourokuCheck/u);
});

test("指導要録は、確認を終えてもフォームの送信では生成せず、生成ボタンを押したときだけ1回送る", async () => {
  const app = { ...YOUROKU, inputs: { "youroku-grade": "年長", "youroku-episode": "積み木で長い道を作った。" } };
  const view = await open(app, { ready: (container) => button(container, "指導要録を生成") !== undefined });
  try {
    const submitters = findAll(view.container, (node) => node.tagName === "BUTTON" && node.getAttribute("type") !== "button");
    assert.deepEqual(submitters.map(({ textContent }) => textContent), []);
    assert.equal(byId(view.container, "youroku-generate-title").getAttribute("tabindex"), "-1", "確認を終えた人のフォーカスの移り先");
    await passInputCheck(view, app);
    await submitForm(view.container);
    assert.equal(sent(view.server, /\/ai-runs$/u).length, 0);
    await press(button(view.container, "指導要録を生成"));
    assert.equal(await waitUntil(() => sent(view.server, /\/ai-runs$/u).length === 1), true);
  } finally {
    view.unmount();
  }
});
