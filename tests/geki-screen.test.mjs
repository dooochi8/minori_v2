import assert from "node:assert/strict";
import test from "node:test";

import { decodeTextDraft, GEKI_FIXTURES, GEKI_SCENES_MAX, GEKI_TEXT_MAX_LENGTH, gekiScriptText, gekiSectionText, parseGekiHeadcount, textResultView } from "../packages/contracts/dist/index.js";

const phases = await import("../apps/client/dist/types/app/geki-compose/phases.js");
const { createTextInputCheck } = await import("../apps/client/dist/types/app/text-generation/input-check.js");
const model = await import("../apps/client/dist/types/app/geki-compose/model.js");
const script = await import("../apps/client/dist/types/app/geki-compose/script.js");
const navigation = await import("../apps/client/dist/types/app/text-generation/navigation.js");
const { createTextClient, TextClientError } = await import("../apps/client/dist/types/app/text-generation/client.js");

const fixture = GEKI_FIXTURES.find((item) => item.id === "nensho-kabu");
const ready = { grade: "年少（3歳児）", theme: "みんなで大きなかぶを抜く", children_count: "6", script_length: "5分程度", cast_request: "", notes: "" };

function run(overrides = {}) {
  return { runId: "run-1", organizationId: "garden-1", userId: "user-1", featureId: "geki", status: "succeeded", settlementStatus: "settled", outcome: { kind: "completed", code: null }, result: { reference: "artifact-1", content: JSON.stringify(fixture.draft) }, artifactIds: [], ...overrides };
}

test("入力の確認：必須項目と人数の範囲を項目ごとに案内し、確認後だけ生成可能になる", () => {
  const cases = [
    [{ grade: "" }, "grade", "学年を選んでください。"],
    [{ theme: "  " }, "theme", "物語のテーマを1〜4096文字で入力してください。"],
    [{ theme: "あ".repeat(GEKI_TEXT_MAX_LENGTH + 1) }, "theme", "物語のテーマを1〜4096文字で入力してください。"],
    [{ children_count: "" }, "children_count", "子どもの人数は1〜40の整数で入力してください。"],
    [{ children_count: "0" }, "children_count", "子どもの人数は1〜40の整数で入力してください。"],
    [{ children_count: "41" }, "children_count", "子どもの人数は1〜40の整数で入力してください。"],
    [{ children_count: "3.5" }, "children_count", "子どもの人数は1〜40の整数で入力してください。"],
    [{ script_length: "30分" }, "script_length", "台本の長さを選んでください。"],
    [{ notes: "あ".repeat(GEKI_TEXT_MAX_LENGTH + 1) }, "notes", "補足は4096文字以内で入力してください。"],
  ];
  for (const [change, field, message] of cases) {
    const state = phases.reduceGekiCheck(createTextInputCheck(), { type: "continue", draft: { ...ready, ...change } });
    assert.deepEqual(state, { phase: "input", error: { field, message } }, message);
  }
  let state = phases.reduceGekiCheck(createTextInputCheck(), { type: "confirm" });
  assert.deepEqual(state, { phase: "input", error: null });
  state = phases.reduceGekiCheck(state, { type: "continue", draft: { ...ready, children_count: " 40 " } });
  assert.equal(state.phase, "privacy");
  state = phases.reduceGekiCheck(state, { type: "confirm" });
  assert.deepEqual(state, { phase: "confirmed", error: null });
  assert.deepEqual(phases.reduceGekiCheck(state, { type: "edit", field: "grade" }), { phase: "input", error: null });
  assert.equal(phases.reduceGekiCheck(createTextInputCheck(), { type: "continue", draft: { ...ready, children_count: "１２" } }).phase, "privacy");
  assert.deepEqual(["6", " ６ ", "40", "0", "41", "3.5", "", "-1", "1e1"].map(parseGekiHeadcount), [6, 6, 40, null, null, null, null, null, null]);
  const checked = phases.checkGekiInput({ ...ready, cast_request: "  ", notes: " 最後に歌う " });
  assert.deepEqual(checked, { kind: "accepted", value: { grade: "年少（3歳児）", theme: "みんなで大きなかぶを抜く", childrenCount: 6, scriptLength: "5分程度", castRequest: null, notes: "最後に歌う" } });
});

test("生成結果：構造化した台本だけを下書きにし、空・拒否・失敗・取消・受付不明・別機能を区別する", () => {
  const view = model.gekiRunView({ kind: "ready", run: run() });
  assert.equal(view.kind, "draft");
  assert.deepEqual(view.draft, fixture.draft);
  for (const kind of ["empty", "refused", "failed", "cancelled"]) {
    assert.equal(model.gekiRunView({ kind: "ready", run: run({ status: "failed", outcome: { kind, code: kind === "cancelled" ? null : "test" }, result: null }) }).kind, kind);
  }
  assert.equal(model.gekiRunView({ kind: "idle" }).kind, "idle");
  assert.equal(model.gekiRunView({ kind: "acceptance_unknown" }).kind, "unknown");
  assert.equal(model.gekiRunView({ kind: "ready", run: run({ status: "running", outcome: null, result: null, settlementStatus: "reconciliation_pending" }) }).kind, "unknown");
  assert.equal(model.gekiRunView({ kind: "ready", run: run({ status: "queued", outcome: null, result: null }) }).kind, "pending");
  assert.equal(model.gekiRunView({ kind: "ready", run: run({ settlementStatus: "reconciliation_pending" }) }).settlementPending, true);
  assert.equal(model.gekiRunView({ kind: "ready", run: run({ featureId: "seisaku" }) }).kind, "error");
  for (const content of ["自由な本文", JSON.stringify({ ...fixture.draft, cast: [] })]) {
    assert.equal(model.gekiRunView({ kind: "ready", run: run({ result: { reference: "artifact-1", content } }) }).kind, "error");
  }
  for (const reason of ["unauthorized", "forbidden", "not_found", "園と実行結果が一致しません。"]) {
    assert.equal(model.gekiRunView({ kind: "error", reason }).kind, "access_denied", reason);
  }
  assert.equal(model.gekiRunView({ kind: "error", reason: "unavailable" }).kind, "error");
});

test("編集：項目・配役・場面・セリフを足し引きし、最後の1行は消さず、行の識別子を保ち、元の下書きを変えない", () => {
  const original = script.gekiEditorFromDraft(fixture.draft);
  assert.equal(original.script.cast[1].role, "いぬ");
  assert.equal(original.script.cast[1].count, "2");
  const ids = [...original.script.cast.map((row) => row.id), ...original.script.scenes.flatMap((scene) => [scene.id, ...scene.lines.map((line) => line.id)])];
  assert.equal(new Set(ids).size, ids.length);
  let editor = script.editGeki(original, { type: "title", value: " 手で直した題名\n" });
  editor = script.editGeki(editor, { type: "cast", index: 0, field: "count", value: "2" });
  editor = script.editGeki(editor, { type: "line", scene: 1, line: 0, field: "text", value: "いっしょに ひこう。" });
  editor = script.editGeki(editor, { type: "add_scene" });
  editor = script.editGeki(editor, { type: "add_line", scene: 2 });
  editor = script.editGeki(editor, { type: "staging", field: "songs", value: "なし" });
  assert.equal(editor.script.title, " 手で直した題名\n");
  assert.equal(editor.script.cast[0].count, "2");
  assert.equal(editor.script.scenes[1].lines[0].text, "いっしょに ひこう。");
  assert.equal(editor.script.scenes.length, 3);
  assert.equal(editor.script.scenes[2].lines.length, 2);
  assert.equal(editor.script.staging_notes.songs, "なし");
  const added = [editor.script.scenes[2].id, ...editor.script.scenes[2].lines.map((line) => line.id)];
  assert.equal(new Set([...ids, ...added]).size, ids.length + added.length);
  const secondLine = editor.script.scenes[2].lines[1].id;
  editor = script.editGeki(editor, { type: "remove_line", scene: 2, line: 0 });
  assert.equal(editor.script.scenes[2].lines[0].id, secondLine);
  assert.equal(script.editGeki(editor, { type: "remove_line", scene: 2, line: 0 }), editor);
  const single = script.editGeki(script.editGeki(editor, { type: "remove_cast", index: 2 }), { type: "remove_cast", index: 1 });
  assert.equal(single.script.cast.length, 1);
  assert.equal(script.editGeki(single, { type: "remove_cast", index: 0 }), single);
  const oneScene = script.editGeki(script.editGeki(editor, { type: "remove_scene", scene: 2 }), { type: "remove_scene", scene: 0 });
  assert.equal(oneScene.script.scenes.length, 1);
  assert.equal(oneScene.script.scenes[0].lines[0].text, "いっしょに ひこう。");
  assert.equal(script.editGeki(oneScene, { type: "remove_scene", scene: 0 }), oneScene);
  assert.equal(original.script.title, fixture.draft.title);
  assert.equal(fixture.draft.cast[0].count, 1);
});

test("保存する本文：編集した台本を契約どおりの下書きにし、空欄・人数の誤り・数の上限は保存しない", () => {
  const original = script.gekiEditorFromDraft(fixture.draft);
  assert.deepEqual(decodeTextDraft("geki", script.gekiDraftText(original.script)), fixture.draft);
  const edited = script.editGeki(script.editGeki(original, { type: "title", value: "直した題名" }), { type: "cast", index: 0, field: "count", value: "２" });
  const saved = decodeTextDraft("geki", script.gekiDraftText(edited.script));
  assert.equal(saved.title, "直した題名");
  assert.equal(saved.cast[0].count, 2);
  assert.doesNotMatch(script.gekiDraftText(edited.script), /"id"|row-/u);
  const blanks = [
    { type: "title", value: " " },
    { type: "synopsis", value: "" },
    { type: "cast", index: 0, field: "role", value: "" },
    { type: "cast", index: 0, field: "description", value: " " },
    { type: "cast", index: 0, field: "count", value: "0" },
    { type: "cast", index: 0, field: "count", value: "たくさん" },
    { type: "line", scene: 0, line: 0, field: "text", value: "" },
    { type: "staging", field: "props", value: "" },
    { type: "add_cast" },
    { type: "add_scene" },
  ];
  for (const change of blanks) assert.equal(script.gekiDraftText(script.editGeki(original, change).script), null, JSON.stringify(change));
  assert.notEqual(script.gekiDraftText(script.editGeki(original, { type: "narration", scene: 0, value: "" }).script), null, "ナレーションは空でもよい");
  const addFilledScene = (editor) => {
    const scene = editor.script.scenes.length;
    const added = script.editGeki(editor, { type: "add_scene" });
    return script.editGeki(script.editGeki(added, { type: "line", scene, line: 0, field: "role", value: "おじいさん" }), { type: "line", scene, line: 0, field: "text", value: "よいしょ。" });
  };
  let many = original;
  while (many.script.scenes.length < GEKI_SCENES_MAX) many = addFilledScene(many);
  assert.notEqual(script.gekiDraftText(many.script), null);
  assert.equal(script.gekiDraftText(addFilledScene(many).script), null);
  const empty = phases.createGekiInputDraft();
  assert.equal(model.gekiHasUnsavedWork(empty, false, false), false);
  assert.equal(model.gekiHasUnsavedWork(empty, true, false), true);
  assert.equal(model.gekiHasUnsavedWork(empty, false, true), true);
  assert.equal(model.gekiHasUnsavedWork({ ...empty, notes: " " }, false, false), true);
});

test("配役の注意：契約の検査（人数の合計・重複・配役にない話し手・出番のない役）と、人数の書式・空の役名を知らせる", () => {
  const editor = script.gekiEditorFromDraft(fixture.draft);
  assert.deepEqual(script.gekiScriptNotices(editor.script, 6), []);
  assert.deepEqual(script.gekiScriptNotices(editor.script, null), []);
  assert.deepEqual(script.gekiScriptNotices(editor.script, 7), ["配役の人数の合計（6人）が、子どもの人数（7人）と合っていません。"]);
  const added = script.editGeki(editor, { type: "add_cast" });
  assert.deepEqual(script.gekiScriptNotices(added.script, 6), ["役名が空の配役かセリフがあります。"]);
  const named = script.editGeki(added, { type: "cast", index: 3, field: "role", value: " かぶ " });
  assert.deepEqual(script.gekiScriptNotices(named.script, 6), [
    "配役の人数の合計（7人）が、子どもの人数（6人）と合っていません。",
    "セリフのない役があります。全員に出番があるか確認してください。",
  ]);
  const broken = script.editGeki(script.editGeki(script.editGeki(editor, { type: "cast", index: 1, field: "role", value: "おじいさん" }), { type: "cast", index: 2, field: "count", value: "41" }), { type: "line", scene: 0, line: 0, field: "role", value: "かぶ" });
  assert.deepEqual(script.gekiScriptNotices(broken.script, 6), [
    "配役の人数は1〜40の整数で入力してください。",
    "同じ役名が配役一覧に2つ以上あります。",
    "台本に、配役一覧にない役名のセリフがあります。",
  ]);
});

test("コピーの本文：項目ごとと台本全体を、JSON でなく読める文にする", () => {
  const { script: draft } = script.gekiEditorFromDraft(fixture.draft);
  assert.equal(gekiSectionText(draft, "title"), "よいしょ、おおきなかぶ");
  assert.equal(gekiSectionText(draft, "cast").split("\n")[0], "おじいさん（1人）：かぶを育てた人。最初にかぶを引っぱる。");
  assert.equal(gekiSectionText(draft, "scenes").split("\n\n")[0], "【場面1】\nナレーション：畑に大きなかぶができました。\nおじいさん「おおきいね。」\nおじいさん「よいしょ。」");
  const withoutNarration = script.editGeki(script.gekiEditorFromDraft(fixture.draft), { type: "narration", scene: 0, value: " " }).script;
  assert.equal(gekiSectionText(withoutNarration, "scenes").split("\n")[1], "おじいさん「おおきいね。」");
  assert.equal(gekiSectionText(draft, "staging_notes"), "小道具：段ボールのかぶ1つ。\n衣装：動物はお面を付ける。\n歌：最後に「よいしょ」の掛け声をみんなで言う。\n動き：一列に並んで前の人の肩を持ち、後ろへ一歩下がる。");
  const all = gekiScriptText(draft);
  assert.deepEqual(all.split("\n").filter((line) => line.startsWith("■")), ["■題名", "■あらすじ", "■配役一覧", "■台本", "■演出・準備のメモ"]);
  assert.doesNotMatch(all, /[{}"]|staging_notes|role/u);
});

test("AI結果の詳細：劇脚本の結果を5つの見出しで表示し、構造の違う本文は表示できない形式にする", () => {
  const view = textResultView("geki", JSON.stringify(fixture.draft));
  assert.equal(view.kind, "sections");
  assert.deepEqual(view.sections.map((section) => section.label), ["題名", "あらすじ", "配役一覧", "台本", "演出・準備のメモ"]);
  assert.equal(view.sections[0].value, "よいしょ、おおきなかぶ");
  assert.doesNotMatch(view.sections.map((section) => section.value).join("\n"), /[{}"]/u);
  assert.equal(textResultView("geki", JSON.stringify({ subject: "件名", body: "本文" })).kind, "unreadable");
});

test("移動の判定：画面・Run・園の変更は入力を捨てる移動とし、受付した Run への遷移だけ通す", () => {
  const a = { pathname: "/ai/geki", search: "" };
  const b = { pathname: "/ai/geki", search: "?runId=run-2&organizationId=garden-1" };
  assert.equal(navigation.textRunNavigationDiscardsInput(a, b), true);
  assert.equal(navigation.textRunNavigationDiscardsInput(a, { pathname: "/", search: "" }), true);
  assert.equal(navigation.textRunNavigationDiscardsInput(b, { ...b, search: "?organizationId=garden-1&runId=run-2&view=1" }), false);
  assert.equal(navigation.textRunAcceptedPush("run-2", a, b), true);
  assert.equal(navigation.textRunAcceptedPush("run-3", a, b), false);
  assert.equal(navigation.textRunAcceptedPush(null, a, b), false);
  assert.equal(navigation.textRunAcceptedPush("run-2", a, { pathname: "/runs", search: b.search }), false);
});

test("テキスト実行の結果：geki は台本の構造で検査し、ほかの機能の下書きとして通さない", async () => {
  assert.deepEqual(decodeTextDraft("geki", JSON.stringify(fixture.draft)), fixture.draft);
  assert.equal(decodeTextDraft("geki", JSON.stringify({ subject: "件名", body: "本文" })), null);
  assert.equal(decodeTextDraft("mail", JSON.stringify(fixture.draft)), null);
  assert.notEqual(decodeTextDraft("mail", JSON.stringify({ subject: "件名", body: "本文" })), null);

  const scope = { featureId: "geki", userId: "geki-user", organizationId: "garden-1" };
  const response = (content) => ({ run_id: "run-1", organization_id: scope.organizationId, user_id: scope.userId, feature_id: "geki", status: "succeeded", settlement_status: "settled", outcome: { kind: "completed", code: null }, result: { kind: "text", reference: "artifact-1", content }, artifact_ids: [] });
  const request = (content) => async (path) => {
    if (path === "/api/auth/get-session") return Response.json({ status: "authenticated", user: { id: scope.userId, name: "合成", email: "geki@example.test" } });
    if (path === "/api/v1/organizations") return Response.json({ userId: scope.userId, organizations: [{ id: scope.organizationId, name: "園", slug: "garden", role: "member", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }] });
    return Response.json(response(content));
  };
  const client = createTextClient(scope, request(JSON.stringify(fixture.draft)));
  const loaded = await client.run("run-1");
  assert.equal(loaded.featureId, "geki");
  await assert.rejects(createTextClient(scope, request(JSON.stringify({ subject: "件名", body: "本文" }))).run("run-1"), (error) => error instanceof TextClientError && error.code === "invalid");
});
