import assert from "node:assert/strict";
import test from "node:test";

import { EHON_FIXTURES, decodeSearchedOutput, ehonNote, savedTextDraft, withoutEhonBook } from "@minori/contracts";

import { featureConfig, organizationId, stubFetch } from "./helpers/ai-worker-fixture.mjs";
import { createGardens, runIdOf } from "./helpers/organization-key-gardens.mjs";

const MODEL = "claude-haiku-5-5";
const [{ books: BOOKS, pages: PAGES }] = EHON_FIXTURES;
const UNCONFIRMED = { ...BOOKS[1], title: "どこにもないえほん", source_url: "https://made-up.example/book" };

const search = { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "雨の日 絵本" } };
const found = { type: "web_search_tool_result", tool_use_id: search.id, content: PAGES.map(({ url, title }) => ({ type: "web_search_result", url, title, encrypted_content: "ZW5j" })) };
const answer = (books) => Response.json({
  id: "msg_1", type: "message", role: "assistant", model: MODEL, stop_reason: "end_turn", content: [search, found, { type: "text", text: JSON.stringify({ books }) }],
  usage: { input_tokens: 10_000, output_tokens: 1_000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, inference_geo: "global", server_tool_use: { web_search_requests: 1 } },
});

async function createLibrary(t, email) {
  const garden = await createGardens(t, {
    AI_PUBLISHED_FEATURES: "ehon",
    AI_FEATURE_CONFIG: JSON.stringify({ ehon: featureConfig({ providerId: "claude", modelId: MODEL, reservedProviderCostJpyMicros: 100_000_000, providerCostJpyMicrosLimit: 5_000_000_000 }) }),
  });
  const cookie = await garden.addOwner(email);
  await garden.addKey(organizationId, { provider: "anthropic", apiKey: "sk-ant-garden-a" });
  let replied = BOOKS;
  const requests = stubFetch(t, () => answer(replied));
  let sequence = 0;
  return {
    ...garden, requests,
    async find(books) {
      replied = books;
      const runId = await runIdOf(await garden.submit(cookie, { featureId: "ehon" }));
      await garden.settle();
      return { runId, run: await (await garden.call(`/api/v1/ai-runs/${runId}`, { cookie })).json() };
    },
    async send(path, method, body) {
      const response = await garden.call(`/api/v1${path}`, { cookie, method, body, gardenId: organizationId, key: `ehon-library-key-${sequence += 1}` });
      const text = await response.text();
      return { status: response.status, text, body: response.headers.get("content-type")?.startsWith("application/json") ? JSON.parse(text) : null };
    },
  };
}

test("いつも検索を頼み、確かめられない本を除いた下書きだけを、出典と一緒に保存する", async (t) => {
  const garden = await createLibrary(t, "ehon-keep@example.test");
  const { run } = await garden.find([BOOKS[0], UNCONFIRMED]);
  const [request] = garden.requests.map(({ body }) => JSON.parse(body));
  assert.equal(request.tools[0].max_uses, 3);
  assert.match(request.messages[0].content, /必ずウェブを検索し/u);
  assert.equal(run.status, "succeeded");
  const stored = decodeSearchedOutput(run.result.content);
  assert.deepEqual(JSON.parse(stored.output), { books: [BOOKS[0]], note: ehonNote(1) });
  assert.deepEqual(stored.sources.map(({ url }) => url), PAGES.map(({ url }) => url));
  assert.doesNotMatch(await garden.storedText(), /どこにもないえほん/u, "除いた本を、どの表にも残さない");
});

test("1冊も見つからないことと、1冊も確かめられないことを、別の終わり方にする", async (t) => {
  const garden = await createLibrary(t, "ehon-none@example.test");
  const none = await garden.find([]);
  assert.deepEqual([none.run.outcome, none.run.result], [{ kind: "empty", code: "empty_output" }, null]);
  const unconfirmed = await garden.find([UNCONFIRMED]);
  assert.deepEqual([unconfirmed.run.outcome, unconfirmed.run.result], [{ kind: "failed", code: "missing_citation" }, null]);
  assert.equal((await garden.outcome(unconfirmed.runId)).consumed, 0, "確かめられなかったときは、園のクレジットを使わない");
});

test("下書きは、直す・本を外す・前の版へ戻すことができ、検索で確かめていない本とリンクは保存できない", async (t) => {
  const garden = await createLibrary(t, "ehon-draft@example.test");
  const { run } = await garden.find(BOOKS);
  const artifact = `/artifacts/${run.result.reference}/drafts`;
  const relinked = { books: [{ ...BOOKS[0], source_url: "https://shop.example/" }], note: "" };
  const refused = await garden.send(artifact, "POST", { initial_text: JSON.stringify(relinked) });
  assert.deepEqual([refused.status, refused.body.code], [400, "INVALID_TEXT_DRAFT"], "最初の下書きにも、確かめていないリンクを入れない");
  const opened = await garden.send(`/artifacts/${run.result.reference}`, "GET");
  assert.deepEqual([opened.status, opened.body.content], [200, savedTextDraft("ehon", run.result.content)], "元の結果も、検索結果の一覧を付けずに返す");
  const { status, body: draft } = await garden.send(artifact, "POST");
  assert.deepEqual([status, draft.text], [201, savedTextDraft("ehon", run.result.content)]);

  let revision = draft.revision;
  const save = async (value, extra = {}) => {
    const saved = await garden.send(`/drafts/${draft.id}`, "PUT", { expected_revision: revision, text: JSON.stringify(value), ...extra });
    if (saved.status === 200) revision = saved.body.revision;
    return saved.status === 200 ? "saved" : saved.body.code;
  };
  const original = JSON.parse(draft.text);
  const edited = { ...original, books: [{ ...original.books[0], reason: "園の雨の散歩に合います。" }, original.books[1]] };
  assert.equal(await save(edited, { create_version: true }), "saved");
  assert.equal(await save(relinked), "INVALID_TEXT_DRAFT");
  assert.equal(await save({ ...edited, books: [...edited.books, UNCONFIRMED] }), "INVALID_TEXT_DRAFT");
  assert.equal(await save(withoutEhonBook(edited, edited.books[0])), "saved");
  assert.equal(await save(edited), "saved", "外した本は、元の結果にある本なので戻せる");
  assert.equal(await save(withoutEhonBook(edited, edited.books[0])), "saved");
  const restored = await garden.send(`/drafts/${draft.id}/versions/1/restore`, "POST", { expected_revision: revision });
  assert.deepEqual([restored.status, JSON.parse(restored.body.text)], [200, edited]);

  const shared = await garden.send(`/artifacts/${run.result.reference}/shares`, "POST", { visibility: "organization", draft_id: draft.id, draft_revision: restored.body.revision });
  assert.deepEqual([shared.status, JSON.parse(shared.body.content)], [201, edited]);
});

test("書き出したファイルにも、確かめたページのリンクが付き、保存の形や検索結果の一覧は出ない", async (t) => {
  const garden = await createLibrary(t, "ehon-export@example.test");
  await garden.find(BOOKS);
  const created = await garden.send("/exports", "POST", { organization_id: organizationId, scope: "own_history", format: "markdown" });
  assert.equal(created.status, 202, JSON.stringify(created.body));
  const { text } = await garden.send(`/exports/${created.body.id}`, "GET");
  for (const { title, source_url: url } of BOOKS) assert.ok(text.includes(`書名：${title}`) && text.includes(`確かめたページ：${url}`), title);
  assert.doesNotMatch(text, /list\.example|retrieved_at|cited_texts/u);

  await garden.database.prepare("UPDATE ai_run_results SET content = '壊れた中身'").run();
  const rest = await garden.send("/exports", "POST", { organization_id: organizationId, scope: "own_history", format: "json" });
  assert.equal(rest.status, 202, "読めない結果が1件あっても、ほかの記録は書き出せる");
  assert.deepEqual((await garden.send(`/exports/${rest.body.id}`, "GET")).body.runs.map(({ result_text: written }) => written), [null]);
});
