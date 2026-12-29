import assert from "node:assert/strict";
import { appendFile, copyFile, mkdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { mock, test } from "node:test";

import { claudeMaxTokens } from "../apps/api/dist/domain/ai/claude-models.js";
import { MODEL, costMicros, createClaudeCaller, imageTokens, largestCost, outcomeOf } from "../scripts/core6-eval/manual-trial/claude.mjs";
import { messageResponse } from "../scripts/core6-eval/manual-trial/fake.mjs";
import { loadTrial } from "../scripts/core6-eval/manual-trial/inputs.mjs";
import { openLedger } from "../scripts/core6-eval/manual-trial/ledger.mjs";
import { ANSWER, REWRITE, SCAN, readAnswer, readScannedPages, readWords } from "../scripts/core6-eval/manual-trial/prompts.mjs";
import { renderReview, renderSummary, reviewQuestions } from "../scripts/core6-eval/manual-trial/report.mjs";
import { readRewrite, remainingCalls, runTrial } from "../scripts/core6-eval/manual-trial/run.mjs";
import { UNCHECKED_LINE, editDistance, readScans, writeCheckFiles } from "../scripts/core6-eval/manual-trial/scan-check.mjs";
import { PAGE_CHARS, PASSED_PAGES, foundWithin, rankPages, searchTerms, splitPages, utf8Bytes } from "../scripts/core6-eval/manual-trial/search.mjs";
import { encodeWhitePngBase64 } from "../packages/contracts/dist/png-output.js";
import { sampleTrial, temporaryDirectory } from "./helpers/manual-trial.mjs";

mock.method(globalThis, "fetch", async () => { throw new Error("real network forbidden"); });

const JPY_PER_USD = 150;
const YEN = 1_000_000;
const succeeded = (value) => ({ kind: "succeeded", output: JSON.stringify(value), delivery: "complete", usage: { inputTokens: 1_000, outputTokens: 100, regionalRate: false } });

test("改ページと約1,000文字でページに分け、文字を落とさない", () => {
  const long = `${"あ".repeat(700)}。${"い".repeat(700)}`;
  const pages = splitPages("園", `一枚目\f${long}\f\f四枚目`);
  assert.deepEqual(pages.map(({ page, text }) => [page, text.length]), [[1, 3], [2, 701], [2, 700], [4, 3]]);
  assert.equal(pages[1].text + pages[2].text, long);
});

test("絵文字の途中で切らない", () => {
  const pages = splitPages("園", `あ${"😀".repeat(PAGE_CHARS)}`);
  assert.ok(pages.every(({ text }) => text.isWellFormed()));
});

test("言葉が途中で改行されていても探せ、表記の幅の違いも吸収する", () => {
  const pages = splitPages("園", "おたよりの配り方\f嘔吐\n物は次亜塩素酸で拭く\fＡＥＤは玄関にある");
  assert.equal(rankPages(pages, searchTerms("嘔吐物の片付け"))[0].page, 2);
  assert.equal(rankPages(pages, searchTerms("aedはどこ"))[0].page, 3);
  assert.deepEqual(rankPages(pages, searchTerms("xyz")), []);
});

test("珍しい言葉のあるページと、同じ数なら短いページを上にし、同じ言葉の繰り返しは頭打ちにする", () => {
  const first = (text, terms) => rankPages(splitPages("園", text), terms)[0].page;
  assert.equal(first("園児園児\f園児嘔吐\f園児園児\f園児園児", ["園児", "嘔吐"]), 2);
  assert.equal(first(`発熱${"あ".repeat(50)}\f発熱あ\f別の話`, ["発熱"]), 2);
  assert.equal(first(`${"発熱".repeat(9)}\f発熱検温${"あ".repeat(14)}\f別の話です`, ["発熱", "検温"]), 2);
});

test("質問は30語、言い換えは40語までを使う", () => {
  const letters = (start, length) => Array.from({ length }, (_, index) => String.fromCodePoint(0x4e00 + start + index)).join("");
  assert.equal(searchTerms(letters(0, 32)).length, 30);
  assert.deepEqual(searchTerms(letters(0, 32)).at(-1), letters(29, 2));
  assert.equal(searchTerms(letters(0, 32), [letters(100, 30), letters(200, 30)]).length, 70);
});

test("ひらがなだけの質問は、ひらがなの2文字でも探す", () => {
  const pages = splitPages("園", "おたよりの配り方\fおむつを替える");
  assert.equal(rankPages(pages, searchTerms("おむつは？"))[0].page, 2);
  assert.equal(searchTerms("おむつの交換").includes("むつ"), false);
});

test("正しいページは、渡す数の中に入ったときだけ見つかったと数える", () => {
  const pages = splitPages("園", "一\f二\f三");
  const evidence = [{ document: "園", page: 3, quote: "三" }];
  assert.equal(foundWithin(pages, evidence, 2), false);
  assert.equal(foundWithin(pages, evidence, 3), true);
  assert.equal(foundWithin(pages, [{ ...evidence[0], page: 2 }], 3), false);
});

test("答えは、渡したページにある抜き書きだけを根拠として認める", () => {
  const pages = splitPages("園", "熱が37.5度以上なら\n電話する\f薬は預からない");
  const sentence = (page, quote) => ({ text: "答え", page, quote });
  const read = (value) => readAnswer(JSON.stringify(value), pages);
  const good = sentence(1, "37.5度以上なら電話する");
  assert.deepEqual(read({ found: true, sentences: [good, sentence(2, "電話する"), sentence(9, "薬"), sentence(1, "　")] }),
    { kind: "answered", sentences: [good], dropped: [sentence(2, "電話する"), sentence(9, "薬"), sentence(1, "　")] });
  assert.equal(read({ found: true, sentences: [sentence(2, "電話する")] }).kind, "missing_citation");
  assert.equal(read({ found: true, sentences: [] }).kind, "missing_citation");
  assert.equal(read({ found: false, sentences: [] }).kind, "not_found");
  for (const broken of [{ found: "yes", sentences: [] }, { found: true }, { found: true, sentences: [{ text: "答え" }] }, null]) assert.equal(read(broken), null);
  assert.equal(readAnswer("{", pages), null);
});

test("言い換えとスキャンの、形の違う応答は使わない", () => {
  assert.deepEqual(readWords('{"words":["発熱"," ","検温"]}'), ["発熱", "検温"]);
  for (const broken of ['{"words":[]}', '{"words":[1]}', '{"words":"発熱"}', "[]", "x"]) assert.equal(readWords(broken), null);
  const pages = [{ number: 1, text: "一" }, { number: 2, text: "" }];
  assert.deepEqual(readScannedPages(JSON.stringify({ pages }), 2), ["一", ""]);
  for (const broken of [pages.slice(1), pages.toReversed(), [...pages, { number: 3, text: "三" }]]) assert.equal(readScannedPages(JSON.stringify({ pages: broken }), 2), null);
});

test("画像20枚と、500文字の質問は受け付ける", async (t) => {
  const directory = await sampleTrial(t);
  await copyScan(directory, 16);
  await editQuestions((questions) => { questions[0].question = "問".repeat(500); })(directory);
  assert.equal((await loadTrial(directory)).scans.length, 20);
});

test("見本を読み、画像を3枚ずつに分ける", async (t) => {
  const trial = await loadTrial(await sampleTrial(t));
  assert.deepEqual([trial.documentCount, trial.pages.length, trial.questions.length, trial.scans.length], [3, 36, 40, 4]);
  assert.deepEqual(trial.scanGroups.map(({ name, images }) => [name, images.length]), [["scan:1", 3], ["scan:2", 1]]);
});

const editQuestions = (edit) => async (directory) => {
  const file = path.join(directory, "questions.json");
  const questions = JSON.parse(await readFile(file, "utf8"));
  edit(questions);
  await writeFile(file, JSON.stringify(questions));
};
const copyScan = async (directory, count) => {
  const scans = path.join(directory, "scans");
  await Promise.all(Array.from({ length: count }, (_, index) => copyFile(path.join(scans, "p04.png"), path.join(scans, `s${index + 10}.png`))));
};
const REFUSED_INPUTS = {
  "画像が21枚": [(directory) => copyScan(directory, 17), /20枚まで.*21枚/u],
  "画像の長い辺が1,569ピクセル": [async (directory) => writeFile(path.join(directory, "scans/p09.png"), Buffer.from(await encodeWhitePngBase64(10, 1_569), "base64")), /p09\.png.*1568ピクセル/u],
  "正しい文字のファイルが空": [(directory) => writeFile(path.join(directory, "scans/p01.txt"), "\n"), /p01\.txt.*文字が無い/u],
  "正しい文字に〓が残っている": [(directory) => writeFile(path.join(directory, "scans/p01.txt"), "〓食\n"), /p01\.txt.*〓/u],
  "質問が501文字": [editQuestions((questions) => { questions[0].question = "問".repeat(501); }), /q01.*500文字/u],
  "引用が、分けたページのいくつもに当たる": [async (directory) => {
    await writeFile(path.join(directory, "documents/改ページなし.txt"), "園長へ連絡する。".repeat(300));
    await editQuestions((questions) => { questions[0].evidence = [{ document: "改ページなし", page: 1, quote: "園長へ連絡" }]; })(directory);
  }, /q01.*3か所に当たる/u],
  "引用が、そのページの原文に無い": [editQuestions((questions) => { questions[0].evidence[0].page = 1; }), /q01.*quote/u],
  "文書に無い質問に根拠がある": [editQuestions((questions) => { questions[39].evidence = questions[0].evidence; }), /q40.*evidence/u],
  "文書にある質問に根拠が無い": [editQuestions((questions) => { questions[0].evidence = []; }), /q01.*evidence/u],
  "ひらがなだけの質問に漢字がある": [editQuestions((questions) => { questions[25].question = "おむつの交換"; }), /q26.*ひらがな/u],
  "質問が1問足りない": [editQuestions((questions) => { questions.pop(); }), /absent.*10件/u],
  "同じ id が2つある": [editQuestions((questions) => { questions[1].id = "q01"; }), /同じ id/u],
  "PDF が混ざっている": [(directory) => writeFile(path.join(directory, "documents/園.pdf"), "x"), /園\.pdf.*\.txt/u],
  "文書がリンクになっている": [(directory) => symlink("/etc/hosts", path.join(directory, "documents/別.txt")), /別\.txt/u],
  "文書が空": [(directory) => writeFile(path.join(directory, "documents/空.txt"), " \f\n"), /空\.txt.*文字が無い/u],
  "PNG ではない画像": [(directory) => writeFile(path.join(directory, "scans/p09.png"), "x"), /p09\.png.*PNG/u],
  "写真の拡張子が違う": [(directory) => writeFile(path.join(directory, "scans/p09.jpg"), "x"), /p09\.jpg/u],
  "画像の無い正しい文字": [(directory) => rename(path.join(directory, "scans/p01.txt"), path.join(directory, "scans/p99.txt")), /p99\.txt.*png/u],
  "Git の作業場所の中": [(directory) => mkdir(path.join(directory, "../.git")), /Git/u],
  "渡すページ数より文書が少ない": [async (directory) => {
    await rm(path.join(directory, "documents"), { recursive: true });
    await mkdir(path.join(directory, "documents"));
    await writeFile(path.join(directory, "documents/園.txt"), "一\f二");
  }, /2ページしかない/u],
};
for (const [title, [breakInput, message]] of Object.entries(REFUSED_INPUTS)) {
  test(`入力を断る: ${title}`, async (t) => {
    const directory = await sampleTrial(t);
    await breakInput(directory);
    await assert.rejects(loadTrial(directory), { message });
  });
}

test("Mac が作る隠しファイルは無視し、スキャンが無くても読める", async (t) => {
  const directory = await sampleTrial(t);
  await writeFile(path.join(directory, "documents/.DS_Store"), "x");
  await rm(path.join(directory, "scans"), { recursive: true });
  assert.deepEqual((await loadTrial(directory)).scans, []);
});

test("最も長い10ページを渡しても、Adapter の上限を超えずに送れる", async () => {
  const pages = Array.from({ length: PASSED_PAGES }, () => ({ document: "園".repeat(100), page: 999, text: "漢".repeat(PAGE_CHARS) }));
  const input = ANSWER.render("問".repeat(500), pages);
  assert.ok(utf8Bytes(input) <= 45_000, `${utf8Bytes(input)}`);
  const caller = createClaudeCaller({ apiKey: "synthetic-key", sendFor: () => async () => messageResponse({ found: false, sentences: [] }, 10) });
  const { result } = await caller({ name: "answer:q01", request: { input, images: [], outputSchema: ANSWER.outputSchema, maxOutputTokens: ANSWER.maxOutputTokens } });
  assert.equal(result.kind, "succeeded");
});

async function sentRequest(request) {
  const sent = [];
  const caller = createClaudeCaller({ apiKey: "synthetic-key", sendFor: () => async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body) });
    return messageResponse({ words: ["検温"] }, 10);
  } });
  await caller({ name: "call", request: { input: "依頼", images: [], ...request } });
  assert.equal(sent.length, 1);
  return sent[0];
}

test("文字だけの要求は本番の Adapter のまま送り、画像の要求は画像を番号の順に付けて考える時間を切る", async () => {
  const words = await sentRequest(REWRITE);
  assert.equal(words.url, "https://api.anthropic.com/v1/messages");
  assert.equal(words.body.model, MODEL);
  assert.deepEqual(words.body.messages, [{ role: "user", content: "依頼" }]);
  assert.equal(Object.hasOwn(words.body, "thinking"), false);

  const images = ["AAAA", "BBBB"].map((pngBase64) => ({ width: 28, height: 28, pngBase64 }));
  const scan = await sentRequest({ ...SCAN, images });
  assert.deepEqual(scan.body.thinking, { type: "disabled" });
  assert.deepEqual(scan.body.messages[0].content, [
    ...images.map(({ pngBase64 }) => ({ type: "image", source: { type: "base64", media_type: "image/png", data: pngBase64 } })),
    { type: "text", text: "依頼" },
  ]);
  assert.equal(scan.body.output_config.format.type, "json_schema");
});

test("送る前に押さえる額は、送った要求で起こりうる額を下回らない", () => {
  const request = { input: "漢".repeat(1_000), images: [{ width: 1_109, height: 1_568 }], maxOutputTokens: 9_000 };
  const worst = costMicros(JPY_PER_USD, { inputTokens: 3_000 + imageTokens(request.images[0]), outputTokens: claudeMaxTokens(9_000), regionalRate: true });
  assert.ok(largestCost(JPY_PER_USD, request) > worst);
  const oneMicroDollar = JPY_PER_USD;
  const imageCost = costMicros(JPY_PER_USD, { inputTokens: 2_240, outputTokens: 0, regionalRate: true });
  assert.ok(largestCost(JPY_PER_USD, request) - largestCost(JPY_PER_USD, { ...request, images: [] }) >= imageCost - oneMicroDollar);
  assert.equal(imageTokens(request.images[0]), 40 * 56);
  assert.equal(costMicros(JPY_PER_USD, { inputTokens: 100_000, outputTokens: 10_000, regionalRate: false }), 2.25 * YEN);
  assert.throws(() => largestCost(JPY_PER_USD, { input: "漢".repeat(33_000), images: [], maxOutputTokens: 1 }), /10万トークン/u);
});

test("Adapter の結果を、済み・失敗・不明・受け付けられなかったに分ける", () => {
  assert.equal(outcomeOf(succeeded({})), "succeeded");
  assert.equal(outcomeOf({ kind: "refused", refusalCode: "provider_refusal" }), "failed");
  assert.equal(outcomeOf({ kind: "acceptance_unknown", errorCode: "provider_timeout" }), "unknown");
  assert.equal(outcomeOf({ kind: "repairable_failure", reason: "temporary_failure", uncharged: "provider_rejected_request" }), "rejected");
});

async function ledgerIn(t, budgetMicros = 100) {
  const file = path.join(await temporaryDirectory(t), "ledger.jsonl");
  const reopen = () => openLedger({ file, budgetMicros });
  return { file, reopen, ledger: reopen() };
}

test("台帳は、途中で切れた最後の行だけを捨て、送りかけの呼び出しを上限の額で数える", async (t) => {
  const { file, reopen, ledger } = await ledgerIn(t);
  ledger.start("one", 40);
  await appendFile(file, '{"type":"settled","key":"one","outco');
  const reopened = reopen();
  assert.deepEqual([reopened.unresolvedKeys(), reopened.spentMicros(), reopened.losses()], [["one"], 40, [{ reason: "interrupted", elapsedMs: null }]]);
  reopened.settle("one", { outcome: "succeeded", costMicros: 5, output: "x" });
  assert.deepEqual([reopen().resultOf("one").output, reopen().spentMicros(), reopen().losses()], ["x", 5, []]);
});

test("次の呼び出しで上限を超えうるなら、書かずに止める。ちょうどなら送れる", async (t) => {
  const { file, ledger } = await ledgerIn(t);
  ledger.start("one", 60);
  const before = await readFile(file, "utf8");
  assert.throws(() => ledger.start("two", 41), /上限の額を超えうる/u);
  assert.equal(await readFile(file, "utf8"), before);
  ledger.start("two", 40);
  assert.equal(ledger.spentMicros(), 100);
});

test("呼び直しても、前に使ったかもしれない額と、分からなかった理由を忘れない", async (t) => {
  const { reopen, ledger } = await ledgerIn(t);
  ledger.start("one", 30);
  ledger.lose("one", { reason: "provider_timeout", elapsedMs: 300 });
  assert.deepEqual([ledger.unresolvedKeys(), ledger.spentMicros()], [["one"], 30]);
  ledger.decideUnresolved("retried");
  ledger.start("one", 30);
  ledger.settle("one", { outcome: "succeeded", costMicros: 10 });
  const reopened = reopen();
  assert.deepEqual([reopened.spentMicros(), reopened.losses()], [40, [{ reason: "provider_timeout", elapsedMs: 300 }]]);
});

test("順番に合わない台帳と、JSON でない行を断る", async (t) => {
  const { file, reopen } = await ledgerIn(t);
  await writeFile(file, '{"type":"settled","key":"one","outcome":"succeeded","costMicros":0}\n');
  assert.throws(reopen, /1 行目が台帳の順番/u);
  await writeFile(file, "x\n");
  assert.throws(reopen, /1 行目が JSON ではない/u);
});

const words = { words: ["確認"] };
const readPages = (images) => ({ pages: images.map((_, index) => ({ number: index + 1, text: "<b>読んだ文字</b>" })) });
function plainReply({ name, request }) {
  if (name.startsWith("rewrite")) return succeeded(words);
  return succeeded(name.startsWith("scan") ? readPages(request.images) : { found: false, sentences: [] });
}
const refused = { kind: "refused", refusalCode: "provider_refusal" };
const rejectedWith = (errorCode) => ({ kind: "permanent_failure", errorCode, uncharged: "provider_rejected_request" });

async function trialRunner(t, { elapsedMs = () => 1_000, budgetMicros = 30 * YEN } = {}) {
  const directory = await sampleTrial(t);
  const ledger = openLedger({ file: path.join(directory, "ledger.jsonl"), budgetMicros });
  const run = async (trial, reply) => {
    const names = [];
    const caller = async (call) => {
      names.push(call.name);
      return { result: reply(call), elapsedMs: elapsedMs(call) };
    };
    let stopped = null;
    try {
      await runTrial(trial, { ledger, jpyPerUsd: JPY_PER_USD, onProgress: () => {}, caller });
    } catch (error) {
      stopped = error.message;
    }
    return { names, stopped };
  };
  const summaryOf = (trial, isFake = false) => renderSummary({ trial, ledger, reviews: reviewQuestions(trial, ledger), readings: readScans(trial, ledger, directory), isFake });
  return { directory, ledger, run, summaryOf, trial: await loadTrial(directory) };
}

test("言い換え、スキャン、文書に無い質問、残りの順に1回ずつ呼ぶ", async (t) => {
  const { trial, run } = await trialRunner(t);
  const { names, stopped } = await run(trial, plainReply);
  assert.equal(stopped, null);
  assert.equal(new Set(names).size, 82);
  assert.deepEqual(names.slice(0, 40), trial.questions.map(({ id }) => `rewrite:${id}`));
  assert.deepEqual(names.slice(40, 42), ["scan:1", "scan:2"]);
  assert.deepEqual(names.slice(42, 52), trial.questions.filter(({ kind }) => kind === "absent").map(({ id }) => `answer:${id}`));
  assert.deepEqual((await run(trial, plainReply)).names, []);
});

test("正しいページの印を直しても呼び直さず、質問や画像を直したら、そこだけ呼び直す", async (t) => {
  const { trial, run } = await trialRunner(t);
  await run(trial, plainReply);
  const [first, ...others] = trial.questions;
  assert.deepEqual((await run({ ...trial, questions: [{ ...first, evidence: others[0].evidence }, ...others] }, plainReply)).names, []);
  assert.deepEqual((await run({ ...trial, questions: [{ ...first, question: "エプロンはいつ着けますか。" }, ...others] }, plainReply)).names, ["rewrite:q01", "answer:q01"]);
  const [group, last] = trial.scanGroups;
  const changed = { ...last, images: last.images.map((image) => ({ ...image, pngBase64: "AAAA" })) };
  assert.deepEqual((await run({ ...trial, scanGroups: [group, changed] }, plainReply)).names, ["scan:2"]);
  const renamed = { ...group, images: group.images.map((image, index) => ({ ...image, name: `別名${index}`, fingerprint: "00000000", correctText: "直した文字" })) };
  assert.deepEqual((await run({ ...trial, scanGroups: [renamed, last] }, plainReply)).names, []);
  const samePages = remainingCalls({ ...trial, pages: trial.pages.map((page) => ({ ...page, text: `${page.text}。` })) }, { resultOf: () => null });
  assert.equal(samePages.answers.length, 40);
});

test("要求の形を断られたスキャンは飛ばして先へ進み、次の実行で料金なしに呼び直す", async (t) => {
  const { trial, run, ledger, summaryOf } = await trialRunner(t);
  const refuseScan = (call) => (call.name === "scan:1" ? rejectedWith("invalid_request") : plainReply(call));
  const first = await run(trial, refuseScan);
  assert.equal(first.names.length, 82);
  assert.match(first.stopped, /断ったスキャンがある: scan:1/u);
  assert.match(summaryOf(trial), /途中の結果。\*\* 残りは、言い換え0回、答え0回、スキャン1回/u);
  const spent = ledger.spentMicros();
  const second = await run(trial, plainReply);
  assert.deepEqual([second.names, second.stopped], [["scan:1"], null]);
  assert.ok(ledger.spentMicros() > spent);
});

for (const reason of ["quota_exhausted", "invalid_request"]) {
  test(`質問の呼び出しが ${reason} で断られたら、その場で止まる`, async (t) => {
    const { trial, run, ledger } = await trialRunner(t);
    const { names, stopped } = await run(trial, () => rejectedWith(reason));
    assert.deepEqual([names.length, ledger.spentMicros()], [1, 0]);
    assert.match(stopped, new RegExp(`受け付けなかった（${reason}）`, "u"));
  });
}

test("途中で止まったら、呼んでいない質問を外れと数えず、合否を出さない", async (t) => {
  const { trial, run, summaryOf } = await trialRunner(t);
  await run(trial, (call) => (call.name === "rewrite:q05" ? { kind: "acceptance_unknown", errorCode: "provider_timeout" } : plainReply(call)));
  const summary = summaryOf(trial);
  assert.match(summary, /まだ判定できない（残り26問）/u);
  assert.match(summary, /本番どおりで見つからなかった質問: なし/u);
  assert.match(summary, /結果が分からなかった呼び出し（上の表に入らない）: provider_timeout 1回/u);
});

test("8秒を超えた言い換えは、本番と同じく使わず、使った場合の数を別に出す", async (t) => {
  const { trial, run, ledger, summaryOf } = await trialRunner(t, { elapsedMs: ({ name }) => (name === "rewrite:q18" ? 8_001 : 8_000) });
  await run(trial, (call) => (call.name.startsWith("rewrite") ? succeeded({ words: ["発熱", "体温", "発作"] }) : plainReply(call)));
  const [q17, q18] = [16, 17].map((index) => readRewrite(ledger, trial.questions[index]));
  assert.deepEqual([q17.words?.length, q17.lateWords, q18.words, q18.lateWords?.length], [3, null, null, 3]);
  const reviewed = reviewQuestions(trial, ledger)[17].found;
  assert.deepEqual([reviewed.passed, reviewed.withLateWords, reviewed.withoutWords], [false, true, false]);
  const summary = summaryOf(trial);
  assert.match(summary, /言い換えを使わなかった質問: q18\n/u);
  assert.match(summary, /\| 言い換え \| 40 \| 8\.0秒 \| 8\.0秒 \| 1回（8秒） \|/u);
});

test("合計の秒数では、言い換えを本番と同じく8秒で打ち切ったものとして数える", async (t) => {
  const { trial, run, summaryOf } = await trialRunner(t, { elapsedMs: ({ name }) => (name.startsWith("rewrite") ? 25_000 : 6_000) });
  await run(trial, plainReply);
  assert.match(summaryOf(trial), /答えの合計 \| \d+ \| 14\.0秒 \| 14\.0秒 \| 0回（30秒） \|/u);
});

test("答えは300秒まで待ち、過ぎたら結果が分からないとする", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const caller = createClaudeCaller({ apiKey: "synthetic-key", sendFor: () => () => new Promise(() => {}) });
  let answered = null;
  const calling = caller({ name: "rewrite:q01", request: { input: "依頼", images: [], ...REWRITE } }).then((answer) => { answered = answer; });
  t.mock.timers.tick(299_999);
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(answered, null);
  t.mock.timers.tick(1);
  await calling;
  assert.deepEqual(answered.result, { kind: "acceptance_unknown", errorCode: "provider_timeout" });
});

test("結果の表は数字と質問の番号だけで、起きたことを1つずつ数える", async (t) => {
  const { directory, trial, run, ledger, summaryOf } = await trialRunner(t, { elapsedMs: ({ name }) => (name === "answer:q01" ? 29_500 : name === "scan:1" ? 100_001 : 1_000) });
  const cite = ({ request }, quote) => succeeded({ found: true, sentences: [{ text: "<script>答え</script>", page: 1, quote: quote ?? request.input.match(/ページ\n(.{6})/u)[1] }, { text: "根拠の無い文", page: 1, quote: "どこにも無い" }] });
  const correct = (call, { evidence: [{ quote }] }) => {
    const pages = call.request.input.split(/^【\d+】.*$/mu).slice(1);
    return succeeded({ found: true, sentences: [{ text: "正しい", page: pages.findIndex((page) => page.replaceAll("\n", "").includes(quote)) + 1, quote }] });
  };
  const replies = {
    "rewrite:q02": () => refused,
    "answer:q01": (call) => correct(call, trial.questions[0]),
    "answer:q02": () => ({ kind: "repairable_failure", reason: "constraint_violation" }),
    "answer:q39": (call) => cite(call, "どこにも無い"),
    "answer:q40": (call) => cite(call),
  };
  await run(trial, (call) => (replies[call.name] ?? plainReply)(call));
  const summary = summaryOf(trial);
  for (const line of [
    "- 言い換えに失敗した質問: q02",
    "| 文書にある | 1 | 28 | 0 | 1 | 0 |",
    "| 文書に無い | 1 | 8 | 1 | 0 | 0 |",
    "- 文書に無い質問で「見つかりませんでした」: 8／10（合格は全部）。ならなかった質問: q39、q40",
    "- 正しいページを引用した答え: 1問",
    "- 根拠が原文に無く、落とした文: 3文",
    "| 答え | 40 | 1.0秒 | 29.5秒 | — |",
    "| 言い換え（8秒で打ち切り）と答えの合計 | 40 | 2.0秒 | 30.5秒 | 1回（30秒） |",
    "| スキャン（3ページずつ） | 2 | 50.5秒 | 100.0秒 | 1回（100秒） |",
    "- 使用量が返らず、上限の額で数えた呼び出し: 2回",
    "- 失敗した呼び出しの理由: provider_refusal 1回、constraint_violation 1回",
  ]) assert.ok(summary.includes(`${line}\n`), `${line}\n---\n${summary}`);
  const foundNotAnswered = reviewQuestions(trial, ledger).filter(({ question, found, answer }) => question.kind !== "absent" && found.passed && answer.kind === "not_found").map(({ question }) => question.id);
  assert.ok(foundNotAnswered.length > 5);
  assert.ok(summary.includes(`になった質問: ${foundNotAnswered.join("、")}\n`));
  for (const text of [...trial.questions.map(({ question }) => question), ...trial.pages.map((page) => page.text.slice(0, 12)), "読んだ文字", "答え</script>", "どこにも無い"]) {
    assert.equal(summary.includes(text), false, text);
  }
  const review = renderReview({ reviews: reviewQuestions(trial, ledger), readings: readScans(trial, ledger, directory), isFake: false });
  assert.equal(/<script|<b>/u.test(review), false);
  assert.match(review, /&lt;script&gt;答え/u);
  assert.match(review, /落とした文.*どこにも無い/u);
  assert.match(review, /default-src 'none'/u);
});

test("費用の内訳は、結果が分からなかった分と中身を変える前の分を足すと合計になる", async (t) => {
  const { trial, run, ledger, summaryOf } = await trialRunner(t);
  await run(trial, (call) => (call.name === "rewrite:q05" ? { kind: "acceptance_unknown", errorCode: "provider_timeout" } : plainReply(call)));
  ledger.decideUnresolved("retried");
  await run(trial, plainReply);
  const amounts = [...summaryOf(trial).matchAll(/\*{0,2}([\d.]+)円\*{0,2}(?:（上限30円）)? \|$/gmu)].map(([, amount]) => Number(amount));
  assert.equal(amounts.length, 5);
  assert.ok(amounts[3] > 0.3, `${amounts}`);
  assert.ok(Math.abs(amounts.slice(0, 4).reduce((total, amount) => total + amount, 0) - amounts[4]) < 0.03, `${amounts}`);
});

test("合うページが1つも無ければ AI に聞かず、そのことを表に出す", async (t) => {
  const { trial, run, summaryOf } = await trialRunner(t);
  const odd = { ...trial, questions: trial.questions.with(39, { ...trial.questions[39], question: "zzz" }) };
  const { names } = await run(odd, (call) => (call.name.startsWith("rewrite") ? succeeded({ words: ["zzz"] }) : plainReply(call)));
  assert.equal(names.includes("answer:q40"), false);
  assert.match(summaryOf(odd), /AI に聞かずに「見つかりませんでした」にした質問: [^\n]*q40\n/u);
});

test("ページが30に満たなければ、当たりやすく出ることを表に書き、大きい園では探して渡すと書く", async (t) => {
  const { trial, summaryOf } = await trialRunner(t);
  const few = summaryOf({ ...trial, pages: trial.pages.slice(0, 29) });
  assert.match(few, /当たりやすく出る。\*\* でたらめに10ページ選んでも34%は当たる/u);
  assert.match(summaryOf({ ...trial, pages: trial.pages.map((page) => ({ ...page, text: "長".repeat(500) })) }), /本番での渡し方: 探して最大10ページ渡す/u);
});

test("6・10・20ページのどこまでで見つかったかを分けて数える", async (t) => {
  const { trial, run, ledger } = await trialRunner(t);
  const pages = splitPages("園", Array.from({ length: 25 }, (_, index) => `${"確認".repeat(30 - index)}${"他".repeat(index * 2)}印${index + 1}番`).join("\f"));
  const questions = [6, 7, 10, 11, 20, 21].map((page) => ({ id: `q${page}`, kind: "written", question: "x", evidence: [{ document: "園", page, quote: `印${page}番` }] }));
  const ranked = { ...trial, pages, questions, scanGroups: [] };
  await run(ranked, plainReply);
  assert.deepEqual(reviewQuestions(ranked, ledger).map(({ found }) => [found.narrower, found.passed, found.wider, found.withoutWords]), [
    [true, true, true, false], [false, true, true, false], [false, true, true, false], [false, false, true, false], [false, false, true, false], [false, false, false, false],
  ]);
});

test("合格線は30問中27問", async (t) => {
  const { trial, run, summaryOf } = await trialRunner(t);
  const answerable = trial.questions.filter(({ kind }) => kind !== "absent");
  const withFound = (passedCount) => ({ ...trial, scanGroups: [], questions: answerable.map((question, index) => ({ ...question, question: index < passedCount ? trial.pages[0].text.slice(0, 200) : "xyz", evidence: [{ document: "health", page: 1, quote: "体を横向きに寝かせ" }] })) });
  const replyNothing = (call) => (call.name.startsWith("rewrite") ? refused : plainReply(call));
  await run(withFound(27), replyNothing);
  assert.match(summaryOf(withFound(27)), /届いた（27問）/u);
  await run(withFound(26), replyNothing);
  assert.match(summaryOf(withFound(26)), /届いていない（26問）/u);
});

test("スキャンは、人が見終えた文字とだけ比べ、直しかけの文字も、別の画像の文字も混ぜない", async (t) => {
  const { directory, trial, run, ledger } = await trialRunner(t);
  await run(trial, plainReply);
  const readings = () => readScans(trial, ledger, directory);
  const last = () => readings()[3];
  writeCheckFiles(readings(), directory);
  const file = path.join(directory, `p04-${trial.scans[3].fingerprint}.txt`);
  assert.deepEqual(readings().map(({ status }) => status), ["checked", "checked", "checked", "unchecked"]);
  await writeFile(file, `\n${UNCHECKED_LINE}\n直しかけ`);
  writeCheckFiles(readings(), directory);
  assert.match(await readFile(file, "utf8"), /直しかけ/u);
  assert.equal(last().status, "unchecked");
  await writeFile(file, " \n");
  assert.equal(last().status, "unchecked");
  await writeFile(file, "読んだ〓字\n");
  assert.equal(last().status, "unchecked");
  await writeFile(file, "<b>読んた文宇</b>\n");
  assert.deepEqual([last().status, last().mistakes, last().characters], ["checked", 2, 12]);

  const group = trial.scanGroups[1];
  const replaced = { ...trial, scanGroups: [trial.scanGroups[0], { ...group, images: [{ ...group.images[0], pngBase64: "AAAA", fingerprint: "00000000" }] }] };
  await run(replaced, plainReply);
  assert.equal(readScans(replaced, ledger, directory)[3].status, "unchecked");
});

test("読み間違いは、抜け・余り・取り違えを1文字ずつ数える", () => {
  assert.deepEqual([["", ""], ["あい", ""], ["あいう", "あう"], ["あう", "あいう"], ["あいう", "あえう"], ["😀", "あ"]].map(([left, right]) => editDistance(left, right)), [0, 2, 1, 1, 1, 1]);
});
