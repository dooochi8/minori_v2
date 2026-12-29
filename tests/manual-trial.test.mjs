import assert from "node:assert/strict";
import { appendFile, mkdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { mock, test } from "node:test";

import { claudeMaxTokens } from "../apps/api/dist/domain/ai/claude-models.js";
import { MODEL, costMicros, createClaudeCaller, imageTokens, largestCost, outcomeOf } from "../scripts/core6-eval/manual-trial/claude.mjs";
import { messageResponse } from "../scripts/core6-eval/manual-trial/fake.mjs";
import { loadTrial, trialIdentity } from "../scripts/core6-eval/manual-trial/inputs.mjs";
import { CallLedger } from "../scripts/core6-eval/manual-trial/ledger.mjs";
import { ANSWER, REWRITE, SCAN, readAnswer, readScannedPages, readWords } from "../scripts/core6-eval/manual-trial/prompts.mjs";
import { renderReview, renderSummary, reviewQuestions } from "../scripts/core6-eval/manual-trial/report.mjs";
import { answerKey, rewriteKey, runTrial } from "../scripts/core6-eval/manual-trial/run.mjs";
import { UNCHECKED_LINE, editDistance, readScans, writeCheckFiles } from "../scripts/core6-eval/manual-trial/scan-check.mjs";
import { PAGE_CHARS, PASSED_PAGES, foundWithin, rankPages, searchTerms, splitPages, utf8Bytes } from "../scripts/core6-eval/manual-trial/search.mjs";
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

test("見本を読み、画像を3枚ずつに分ける", async (t) => {
  const trial = await loadTrial(await sampleTrial(t));
  assert.deepEqual([trial.documentCount, trial.pages.length, trial.questions.length, trial.scans.length], [3, 36, 40, 4]);
  assert.deepEqual(trial.scanGroups.map(({ key, images }) => [key, images.length]), [["scan:1", 3], ["scan:2", 1]]);
  assert.equal(trialIdentity(trial, 150) === trialIdentity(trial, 151), false);
});

const editQuestions = (edit) => async (directory) => {
  const file = path.join(directory, "questions.json");
  const questions = JSON.parse(await readFile(file, "utf8"));
  edit(questions);
  await writeFile(file, JSON.stringify(questions));
};
const REFUSED_INPUTS = {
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
  const { result } = await caller("answer:q01", { input, images: [], outputSchema: ANSWER.outputSchema, maxOutputTokens: ANSWER.maxOutputTokens });
  assert.equal(result.kind, "succeeded");
});

async function sentRequest(request) {
  const sent = [];
  const caller = createClaudeCaller({ apiKey: "synthetic-key", sendFor: (key) => async (url, init) => {
    sent.push({ key, url, body: JSON.parse(init.body) });
    return messageResponse({ words: ["検温"] }, 10);
  } });
  await caller("call", { input: "依頼", images: [], ...request });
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
  const reopen = () => new CallLedger({ file, budgetMicros });
  const ledger = reopen();
  ledger.open("a");
  return { file, reopen, ledger };
}

test("台帳は、途中で切れた最後の行だけを捨て、送りかけの呼び出しを上限の額で数える", async (t) => {
  const { file, reopen, ledger } = await ledgerIn(t);
  ledger.start("one", 40);
  await appendFile(file, '{"type":"settled","key":"one","outco');
  const reopened = reopen();
  assert.deepEqual([reopened.pendingKeys(), reopened.spentMicros()], [["one"], 40]);
  reopened.settle("one", { outcome: "succeeded", costMicros: 5, output: "x" });
  assert.deepEqual([reopen().resultOf("one").output, reopen().spentMicros()], ["x", 5]);
});

test("次の呼び出しで上限を超えうるなら、書かずに止める。ちょうどなら送れる", async (t) => {
  const { file, ledger } = await ledgerIn(t);
  ledger.start("one", 60);
  const before = await readFile(file, "utf8");
  assert.throws(() => ledger.start("two", 41), { reason: "budget" });
  assert.equal(await readFile(file, "utf8"), before);
  ledger.start("two", 40);
  assert.equal(ledger.spentMicros(), 100);
});

test("呼び直しても、前に使ったかもしれない額を忘れない", async (t) => {
  const { reopen, ledger } = await ledgerIn(t);
  ledger.start("one", 30);
  ledger.decidePending("retried");
  ledger.start("one", 30);
  ledger.settle("one", { outcome: "succeeded", costMicros: 10 });
  assert.equal(ledger.spentMicros(), 40);
  assert.throws(() => reopen().open("b"), /--restart/u);
  const restarted = reopen();
  restarted.open("b", { restart: true });
  assert.deepEqual([restarted.spentMicros(), restarted.resultOf("one"), reopen().spentMicros()], [40, null, 40]);
});

test("順番に合わない台帳と、JSON でない行を断る", async (t) => {
  const { file, reopen } = await ledgerIn(t);
  await appendFile(file, '{"type":"settled","key":"one","outcome":"succeeded","costMicros":0}\n');
  assert.throws(reopen, /2 行目/u);
  await writeFile(file, "x\n");
  assert.throws(reopen, /1 行目が JSON ではない/u);
});

async function finishedTrial(t, reply) {
  const directory = await sampleTrial(t);
  const trial = await loadTrial(directory);
  const ledger = new CallLedger({ file: path.join(directory, "ledger.jsonl"), budgetMicros: 30 * YEN });
  ledger.open("a");
  const calls = [];
  await runTrial(trial, {
    ledger, jpyPerUsd: JPY_PER_USD, onProgress: () => {}, caller: async (key, request) => {
      calls.push(key);
      return { result: reply(key, request), elapsedMs: 9_000 };
    },
  });
  return { directory, trial, ledger, calls };
}

const plainReply = (key, { images }) => succeeded(key.startsWith("rewrite") ? { words: ["確認"] } : key.startsWith("scan") ? { pages: images.map((_, index) => ({ number: index + 1, text: "<b>読んだ文字</b>" })) } : { found: false, sentences: [] });

test("言い換え、スキャン、文書に無い質問、残りの順に1回ずつ呼ぶ", async (t) => {
  const { trial, calls } = await finishedTrial(t, plainReply);
  assert.equal(new Set(calls).size, 82);
  assert.deepEqual(calls.slice(0, 40), trial.questions.map(rewriteKey));
  assert.deepEqual(calls.slice(40, 42), ["scan:1", "scan:2"]);
  assert.deepEqual(calls.slice(42, 52), trial.questions.filter(({ kind }) => kind === "absent").map(answerKey));
});

test("結果の表は数字と質問の番号だけで、確認の画面は本文を文字として出す", async (t) => {
  const { directory, trial, ledger } = await finishedTrial(t, (key, request) => {
    if (key === "rewrite:q01") return { kind: "refused", refusalCode: "provider_refusal" };
    if (key === "answer:q40") return succeeded({ found: true, sentences: [{ text: "<script>答え</script>", page: 1, quote: request.input.match(/ページ\n(.{6})/u)[1] }] });
    return plainReply(key, request);
  });
  const readings = readScans(trial, ledger, directory);
  const view = { trial, ledger, reviews: reviewQuestions(trial, ledger), readings, isFake: false };
  const summary = renderSummary(view);
  assert.match(summary, /言い換えが使えなかった質問: q01/u);
  assert.match(summary, /文書に無いのに答えた質問: q40/u);
  assert.match(summary, /\| 言い換え \| 40 \| 9\.0秒 \| 9\.0秒 \| 40回（8秒） \|/u);
  assert.match(summary, /使用量が返らず、上限の額で数えた呼び出し: 1回/u);
  for (const text of [...trial.questions.map(({ question }) => question), ...trial.pages.map((page) => page.text.slice(0, 12)), "読んだ文字", "答え</script>"]) {
    assert.equal(summary.includes(text), false, text);
  }
  const review = renderReview(view);
  assert.equal(/<script|<b>/u.test(review), false);
  assert.match(review, /&lt;script&gt;答え/u);
  assert.match(review, /default-src 'none'/u);
});

test("6・10・20ページのどこまでで見つかったかを分けて数える", async (t) => {
  const { trial, ledger } = await finishedTrial(t, plainReply);
  const pages = splitPages("園", Array.from({ length: 25 }, (_, index) => `${"確認".repeat(30 - index)}${"他".repeat(index * 2)}印${index + 1}番`).join("\f"));
  const questionAt = (page) => ({ ...trial.questions[0], question: "x", evidence: [{ document: "園", page, quote: `印${page}番` }] });
  const reviews = reviewQuestions({ ...trial, pages, questions: [6, 7, 10, 11, 20, 21].map(questionAt) }, ledger);
  assert.deepEqual(reviews.map(({ found }) => [found.narrower, found.passed, found.wider, found.withoutWords]), [
    [true, true, true, false], [false, true, true, false], [false, true, true, false], [false, false, true, false], [false, false, true, false], [false, false, false, false],
  ]);
});

test("合格線は30問中27問", async (t) => {
  const { trial, ledger } = await finishedTrial(t, plainReply);
  const reviews = reviewQuestions(trial, ledger);
  const summaryWith = (passedCount) => {
    let left = passedCount;
    const adjusted = reviews.map((review) => (review.question.kind === "absent" ? review : { ...review, found: { ...review.found, passed: left-- > 0 } }));
    return renderSummary({ trial, ledger, reviews: adjusted, readings: [], isFake: false });
  };
  assert.match(summaryWith(27), /届いた（27問）/u);
  assert.match(summaryWith(26), /届いていない（26問）/u);
});

test("スキャンは、人が見終えた文字とだけ比べ、直しかけの文字を上書きしない", async (t) => {
  const { directory, trial, ledger } = await finishedTrial(t, plainReply);
  const statuses = () => readScans(trial, ledger, directory).map(({ status }) => status);
  writeCheckFiles(readScans(trial, ledger, directory), directory);
  const file = path.join(directory, "p04.txt");
  assert.deepEqual(statuses(), ["checked", "checked", "checked", "unchecked"]);
  await writeFile(file, `${UNCHECKED_LINE}\n直しかけ`);
  writeCheckFiles(readScans(trial, ledger, directory), directory);
  assert.match(await readFile(file, "utf8"), /直しかけ/u);
  await writeFile(file, "<b>読んた文宇</b>\n");
  const checked = readScans(trial, ledger, directory)[3];
  assert.deepEqual([checked.status, checked.mistakes, checked.characters], ["checked", 2, 12]);
});

test("読み間違いは、抜け・余り・取り違えを1文字ずつ数える", () => {
  assert.deepEqual([["", ""], ["あい", ""], ["あいう", "あう"], ["あう", "あいう"], ["あいう", "あえう"], ["😀", "あ"]].map(([left, right]) => editDistance(left, right)), [0, 2, 1, 1, 1, 1]);
});
