import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const { textUnavailableCopy } = await import("../apps/client/dist/types/app/text-generation/copy.js");
const { mailUnavailableButton } = await import("../apps/client/dist/types/app/mail-compose/copy.js");

const [routes, home, mailRoute, components, model, styles, aiComponents] = await Promise.all([
  readFile(new URL("../apps/client/app/routes.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/home.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/mail.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/mail-compose/components.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/mail-compose/model.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/compose-screen.css", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/ai-results/components.tsx", import.meta.url), "utf8"),
]);

test("メール返信の独立routeとホーム導線を持つ", () => {
  assert.match(routes, /route\("ai\/mail", "routes\/mail\.tsx"\)/u);
  assert.match(home, /to=\{action\.href\}/u);
  assert.match(home, /入力画面を開く/u);
  assert.match(mailRoute, /AppFrame/u);
  assert.match(mailRoute, /GardenSelector/u);
});

test("メール入力は既存仕様を継承し、公開状態と確認後の明示生成だけを共通処理へ渡す", () => {
  for (const value of [
    "mail-original-email",
    "mail-reply-points",
    "mail-tone",
    "mail-language",
    "mail-subject",
    "mail-body",
    "ビジネス（敬語）",
    "カジュアル",
    "フレンドリー",
    "謝罪",
    "お礼",
    "最高敬語",
    "日本語",
    "英語",
    "中国語（簡体字）",
    "中国語（繁体字）",
  ]) {
    assert.match(components, new RegExp(value, "u"));
  }
  assert.match(components, /mailUnavailableButton\(generation\.availability\)/u);
  assert.equal(mailUnavailableButton("unpublished"), "返信文面を生成（準備中）");
  assert.match(components, /disabled=\{!canGenerate\}/u);
  assert.match(components, /確認へ進む/u);
  assert.match(components, /<ComposePrivacyCheck\s+screen="mail"/u);
  assert.match(components, /textUnavailableCopy\(generation\.availability\)\.heading/u);
  assert.equal(textUnavailableCopy("unpublished").heading, "この機能はまだ公開されていません");
  assert.match(components, /生成は始まりません/u);
  assert.doesNotMatch(components, /VersionSharePanel/u);
  assert.doesNotMatch(components, /fetch\(/u);
  assert.doesNotMatch(components, /localStorage|sessionStorage|webStorage\(|indexedDB/u);
});

test("画面は入力→確認→生成→結果の編集の順に並び、手動の編集欄は明示操作か内容があるときだけ出す", () => {
  const positions = [
    'id="mail-input-title"',
    '<ComposePrivacyCheck',
    'id="mail-unpublished-title"',
    'id="mail-generate-title"',
    "<MailGeneratedSource",
    "<PersistentTextEditor",
    "<MailSourcePanel",
    'id="mail-manual-edit"',
  ].map((marker) => [marker, components.indexOf(marker)]);
  for (const [marker, position] of positions) assert.notEqual(position, -1, marker);
  for (let index = 1; index < positions.length; index += 1) {
    assert.ok(positions[index - 1][1] < positions[index][1], `${positions[index - 1][0]} は ${positions[index][0]} より前`);
  }
  assert.match(components, /\{manualEditor\.visible \? <fieldset id="mail-manual-edit"/u);
  assert.match(components, /aria-expanded=\{manualEditor\.visible\}/u);
  assert.match(components, /disabled=\{generation\.busy \|\| manualEditor\.toggle === "locked"\}/u);
  assert.match(components, /件名と本文を自分で書く/u);
  assert.match(components, /textUnavailableCopy\(generation\.availability\)\.note/u);
  assert.equal(textUnavailableCopy("unpublished").note, "この環境ではまだ生成できません（準備中）。");
});

test("手動の編集欄は、手動の状態で開いたときか内容があるときだけ出し、内容がある間は閉じられない", async () => {
  const { mailManualEditor } = await import(new URL("../apps/client/dist/types/app/mail-compose/generation-model.js", import.meta.url));
  const cases = [
    [{ active: false, open: false, hasContent: false }, { visible: false, toggle: "hidden" }],
    [{ active: false, open: true, hasContent: true }, { visible: false, toggle: "hidden" }],
    [{ active: true, open: false, hasContent: false }, { visible: false, toggle: "available" }],
    [{ active: true, open: true, hasContent: false }, { visible: true, toggle: "available" }],
    [{ active: true, open: false, hasContent: true }, { visible: true, toggle: "locked" }],
    [{ active: true, open: true, hasContent: true }, { visible: true, toggle: "locked" }],
  ];
  for (const [state, expected] of cases) assert.deepEqual(mailManualEditor(state), expected, JSON.stringify(state));
});

test("件名・本文の明示コピーは実状態を表示し、元出力を推測分割しない", () => {
  assert.match(components, /navigator\.clipboard\.writeText/u);
  assert.match(model, /kind: "success"/u);
  assert.match(model, /kind: "unsupported"/u);
  assert.match(model, /kind: "failed"/u);
  assert.match(components, /元出力を本文欄へ入れる/u);
  assert.match(components, /disabled=\{!canUseSource\}/u);
  assert.match(components, /本文に編集内容があるため、元出力で上書きしません/u);
  assert.match(components, /件名と本文の境界は推測していません/u);
  const subject = components.slice(components.indexOf('id="mail-subject"'), components.indexOf('id="mail-body"'));
  const body = components.slice(components.indexOf('id="mail-body"'), components.indexOf("</fieldset>", components.indexOf('id="mail-body"')));
  assert.doesNotMatch(subject, /reduceMailCheck/u);
  assert.doesNotMatch(body, /reduceMailCheck/u);
  assert.match(components, /run\.featureId !== "mail"/u);
  assert.match(components, /run\.status !== "succeeded"/u);
  assert.match(components, /run\.settlementStatus === "settled"/u);
  assert.match(aiComponents, /この結果を編集する/u);
});

test("コピー境界は成功・空・非対応・拒否を区別し、非同期結果を捏造しない", async () => {
  const compiled = new URL("../apps/client/dist/types/app/mail-compose/model.js", import.meta.url);
  const { copyMailText, createMailCopyController } = await import(compiled);
  const written = [];
  assert.deepEqual(await copyMailText("本文", async (value) => { written.push(value); }), { kind: "success" });
  assert.deepEqual(await copyMailText("", async () => { throw new Error("must not write"); }), { kind: "empty" });
  assert.deepEqual(await copyMailText("   ", async () => { throw new Error("must not write"); }), { kind: "empty" });
  assert.deepEqual(await copyMailText("本文", undefined), { kind: "unsupported" });
  assert.deepEqual(await copyMailText("本文", async () => { throw new Error("permission denied"); }), { kind: "failed" });
  assert.deepEqual(written, ["本文"]);

  let resolveFirst;
  const controller = createMailCopyController();
  const first = controller.copy("古い本文", () => new Promise((resolve) => { resolveFirst = resolve; }));
  const second = controller.copy("新しい本文", async () => undefined);
  assert.deepEqual(await second.promise, { kind: "success" });
  assert.equal(controller.isCurrent(second.attempt), true);
  resolveFirst();
  assert.deepEqual(await first.promise, { kind: "success" });
  assert.equal(controller.isCurrent(first.attempt), false);
});

test("個人情報注意、狭幅、操作域、reduced-motionを持つ", () => {
  assert.match(components, /生成を実行すると、入力した材料を処理に送信します/u);
  assert.match(components, /入力材料と生成前の手動編集は再読み込みで失われます/u);
  assert.match(components, /createMailCopyController/u);
  assert.match(model, /copyMailText/u);
  assert.match(styles, /min-height: var\(--app-touch-target-min\)/u);
  assert.match(styles, /font-size: 1rem/u);
  assert.match(styles, /@media \(max-width: 32rem\)/u);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)/u);
  assert.match(styles, /@media \(hover: hover\) and \(pointer: fine\)/u);
  assert.doesNotMatch(styles, /transition:\s*all/u);
});
