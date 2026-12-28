import assert from "node:assert/strict";
import test from "node:test";
import { createTextClient, TextClientError, textFeatureAvailability } from "../apps/client/dist/types/app/text-generation/client.js";
import { decodeTextDraft, encodeTextDraft, TEXT_FIELDS } from "../packages/contracts/dist/text-generation.js";
import { ORGANIZATION_AI_KEY_UNAVAILABLE_CODE, ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE } from "../packages/contracts/dist/index.js";
import { textSuspensionMessage } from "../apps/client/dist/types/app/text-generation/hooks.js";

const scope = { featureId: "mail", userId: "text-user", organizationId: "garden-second" };
const text = JSON.stringify({ subject: "編集件名", body: "未明示保存の本文\n空白も保持  " });
const NO_KEY_TROUBLE = { blockedFeatureIds: [], failingProviders: [] };
function fixture({ suspendedFeatureIds = [], aiKeys = NO_KEY_TROUBLE } = {}) {
  let userId = scope.userId;
  const paths = [];
  const request = async (path, init) => {
    paths.push({ path, init });
    if (path === "/api/auth/get-session") return Response.json({ status: "authenticated", user: { id: userId, name: "合成", email: "text@example.test" } });
    if (path === "/api/v1/organizations") return Response.json({ userId, organizations: [{ id: "garden-first", name: "先頭園", slug: "first", role: "member", suspendedFeatureIds: [], aiKeys: NO_KEY_TROUBLE, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }, { id: "garden-second", name: "二番目園", slug: "second", role: "member", suspendedFeatureIds, aiKeys, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }] });
    if (path === "/api/v1/features") return Response.json([{ id: "mail", name: "メール返信", available: true, ui_type: "form" }]);
    return Response.json({ id: "draft-1", artifact_id: "result-1", organization_id: scope.organizationId, user_id: scope.userId, feature_id: scope.featureId, revision: 1, text });
  };
  return { request, paths, changeUser: (next) => { userId = next; } };
}

test("全テキスト項目の上限とescapingをロスレスに保存できる", () => {
  for (const feature of ["mail", "seisaku", "youroku"]) {
    const draft = Object.fromEntries(TEXT_FIELDS[feature].map((field) => [field, "\u0001".repeat(4096)]));
    const serialized = encodeTextDraft(feature, draft);
    assert.deepEqual(decodeTextDraft(feature, serialized), draft);
    assert.equal(decodeTextDraft(feature, JSON.stringify({ ...draft, extra: "bad" })), null);
    assert.equal(decodeTextDraft(feature, JSON.stringify({ ...draft, [TEXT_FIELDS[feature][0]]: "a".repeat(4097) })), null);
  }
  assert.deepEqual(decodeTextDraft("mail", text), JSON.parse(text));
});

test("公開されていても、選んだ園で運営が止めた App とキーが使えない App は生成できない扱いにし、同意待ちを先に伝える", () => {
  const cases = [
    ["published", null, "available"], ["published", "suspended", "suspended"], ["published", "ai_key_unavailable", "ai_key_unavailable"],
    ["unpublished", null, "unpublished"], ["unpublished", "suspended", "suspended"], ["unpublished", "ai_key_unavailable", "unpublished"],
    ["consent_required", null, "consent_required"], ["consent_required", "suspended", "consent_required"], ["consent_required", "ai_key_unavailable", "consent_required"],
  ];
  for (const [publication, stop, expected] of cases) assert.equal(textFeatureAvailability(publication, stop), expected, `${publication} と ${stop}`);
});

test("公開の確認は機能一覧だけで決め、園一覧は前後の確認にだけ使う", async () => {
  const open = fixture();
  assert.equal(await createTextClient(scope, open.request).publication(), "published");
  assert.equal(open.paths.filter((entry) => entry.path === "/api/v1/organizations").length, 2);
  const closed = createTextClient(scope, (path, init) => path === "/api/v1/features" ? Response.json([{ id: "mail", name: "メール返信", available: false, ui_type: "form" }]) : open.request(path, init));
  assert.equal(await closed.publication(), "unpublished");
});

test("非先頭園のSessionと所属を前後確認し、actorを送らずdraftを取得する", async () => {
  const f = fixture();
  const client = createTextClient(scope, f.request);
  const draft = await client.createDraft("result-1", "create-draft-key-0001");
  assert.equal(draft.text, text);
  assert.deepEqual(f.paths.map((entry) => entry.path), ["/api/auth/get-session", "/api/v1/organizations", "/api/v1/artifacts/result-1/drafts", "/api/auth/get-session", "/api/v1/organizations"]);
  assert.equal(f.paths[2].init.body, undefined);
  assert.equal(f.paths[2].init.headers["X-Minori-Organization-Id"], scope.organizationId);
  assert.equal(f.paths[2].init.headers["Idempotency-Key"], "create-draft-key-0001");
});

test("旧遅延200の後に本人が替わった場合は本文を返さない", async () => {
  const f = fixture();
  const request = async (path, init) => {
    const response = await f.request(path, init);
    if (path === "/api/v1/drafts/draft-1") f.changeUser("other-user");
    return response;
  };
  await assert.rejects(createTextClient(scope, request).draft("draft-1"), (error) => error instanceof TextClientError && error.code === "unauthorized");
});

test("Session401では本文のHTTPを呼ばない", async () => {
  const paths = [];
  const client = createTextClient(scope, async (path) => { paths.push(path); return new Response(null, { status: 401 }); });
  await assert.rejects(client.draft("draft-1"), { code: "unauthorized" });
  assert.deepEqual(paths, ["/api/auth/get-session"]);
});

test("メンテナンス中のSessionは使えない扱いにして、ログイン切れ（unauthorized）にしない。本文のHTTPも呼ばない", async () => {
  const paths = [];
  const client = createTextClient(scope, async (path) => {
    paths.push(path);
    return new Response(JSON.stringify({ code: "MAINTENANCE", message: "ただいまメンテナンス中です。" }), { status: 503, headers: { "minori-maintenance": "closed" } });
  });
  await assert.rejects(client.draft("draft-1"), (error) => error instanceof TextClientError && error.code === "unavailable");
  await assert.rejects(client.save({ id: "draft-1", artifact_id: "result-1", organization_id: scope.organizationId, user_id: scope.userId, feature_id: scope.featureId, revision: 3, text }, text, true, "save-draft-maintenance"), (error) => error instanceof TextClientError && error.code === "unavailable");
  assert.deepEqual(paths, ["/api/auth/get-session", "/api/auth/get-session"]);
});

test("revision409を競合として返し、勝手に再送しない", async () => {
  const f = fixture();
  const paths = [];
  const client = createTextClient(scope, async (path, init) => {
    paths.push(path);
    if (path === "/api/v1/drafts/draft-1") return new Response(null, { status: 409 });
    return f.request(path, init);
  });
  await assert.rejects(client.save({ id: "draft-1", artifact_id: "result-1", organization_id: scope.organizationId, user_id: scope.userId, feature_id: scope.featureId, revision: 3, text }, text, true, "save-draft-key-0001"), { code: "conflict" });
  assert.equal(paths.filter((path) => path === "/api/v1/drafts/draft-1").length, 1);
});


test("20保存版の最大9項目を応答上限で失わず読む", async () => {
  const f = fixture();
  const text = JSON.stringify(Object.fromEntries(TEXT_FIELDS.seisaku.map((field) => [field, "\u0001".repeat(4096)])));
  const items = Array.from({ length: 20 }, (_, index) => ({ version: 20 - index, text, saved_at: "2026-10-17T00:00:00.000Z" }));
  const client = createTextClient({ ...scope, featureId: "seisaku" }, (path, init) => path.endsWith("/versions") ? Response.json({ items }) : f.request(path, init));
  assert.deepEqual(await client.versions("draft-1"), items);
});

test("成功応答のJSONが欠けてもmutationを再実行可能としない", async () => {
  const f = fixture();
  let mutations = 0;
  const client = createTextClient(scope, (path, init) => {
    if (path === "/api/v1/artifacts/result-1/drafts") { mutations++; return new Response('{"id":'); }
    return f.request(path, init);
  });
  await assert.rejects(client.createDraft("result-1", "lost-response-key-001"), { code: "unknown" });
  assert.equal(mutations, 1);
});

test("受付後のSession確認失敗はmutationの未確定情報を維持する", async () => {
  const f = fixture();
  let accepted = false;
  const client = createTextClient(scope, (path, init) => {
    if (path.endsWith("/ai-runs")) { accepted = true; return Response.json({run_id:"accepted-run",parent_run_id:null},{status:202}); }
    if (accepted && path === "/api/auth/get-session") return new Response(null,{status:503});
    return f.request(path,init);
  });
  await assert.rejects(client.submit({},"accepted-but-lost-0001"), error => error instanceof TextClientError && error.code === "unavailable" && error.mutationMayHaveCommitted === true);
});


test("応答の園/本人/機能が違えば本文を返さない", async () => {
  for (const mismatch of [{ organization_id: "garden-first" }, { user_id: "other-user" }, { feature_id: "seisaku" }]) {
    const f=fixture();
    const client=createTextClient(scope, (path, init) => path.endsWith("/drafts/draft-1") ? Response.json({id:"draft-1",artifact_id:"result-1",revision:1,text,organization_id:scope.organizationId,user_id:scope.userId,feature_id:scope.featureId,...mismatch}) : f.request(path,init));
    await assert.rejects(client.draft("draft-1"), {code:"invalid"});
  }
});


test("Sessionの一時エラーは未認証と区別し、本文HTTPを呼ばない", async () => {
  for (const response of [() => new Response(null, {status:503}), () => new Response('{"status":'), () => {throw new Error("network interrupted");}]) {
    const paths = [];
    const client = createTextClient(scope, async (path) => { paths.push(path); return response(); });
    await assert.rejects(client.draft("draft-1"), {code:"unavailable",mutationMayHaveCommitted:false});
    assert.deepEqual(paths, ["/api/auth/get-session"]);
  }
});


test("所属園取得の一時エラーは所属拒否と区別する", async () => {
  const f = fixture();
  const client = createTextClient(scope, (path, init) => path === "/api/v1/organizations" ? new Response(null,{status:503}) : f.request(path, init));
  await assert.rejects(client.draft("draft-1"), {code:"unavailable",mutationMayHaveCommitted:false});
  assert.equal(f.paths.some(item => item.path.includes("/drafts/")), false);
});

test("新規下書きの明示引継ぎ値を送るが、既存Draftの保存値を採用する", async () => {
  const f=fixture(); const seed=JSON.stringify({subject:"",body:" 引継ぎ\n\n末尾  "});
  let body;
  const client=createTextClient(scope,async(path,init)=>{
    if(path==="/api/v1/artifacts/result-1/drafts") body=init.body;
    return f.request(path,init);
  });
  const draft=await client.createDraft("result-1","seed-draft-key-0001",undefined,seed);
  assert.deepEqual(JSON.parse(body),{initial_text:seed});
  assert.equal(draft.text,text,'初期値よりserverが返した保存済みDraftを正本とする');
});

test("受付202以外の成功ステータスからRunの受付を確定しない", async () => {
  for (const status of [200,201,203]) {
    const f=fixture(); let posts=0;
    const client=createTextClient(scope,(path,init)=>{
      if(path.endsWith('/ai-runs')) { posts++; return Response.json({run_id:'accepted-run',parent_run_id:null},{status}); }
      return f.request(path,init);
    });
    await assert.rejects(client.submit({},'unexpected-status-0001'),{code:'unknown'});
    assert.equal(posts,1);
  }
});

const quotaBody = { code: "QUOTA_EXCEEDED", message: "利用枠を超えています。" };
test("正規quota拒否だけを受付専用型で返し、初回と再生成の前後認可を確認する", async () => {
  for (const parent of [undefined, "parent-run"]) {
    const f = fixture(); let posts = 0;
    const client = createTextClient(scope, (path, init) => {
      if (init?.method === "POST") { posts++; return Response.json(quotaBody, { status: 429 }); }
      return f.request(path, init);
    });
    await assert.rejects(client.submit({}, "quota-confirmed-0001", parent), error => error.reason === "quota_exceeded" && !(error instanceof TextClientError));
    assert.equal(posts, 1);
    assert.deepEqual(f.paths.map(entry => entry.path), ["/api/auth/get-session", "/api/v1/organizations", "/api/auth/get-session", "/api/v1/organizations"]);
  }
});

test("外部AI送信の許可がない 403 は、運営の停止と区別した受付拒否として返す", async () => {
  for (const parent of [undefined, "parent-run"]) {
    const f = fixture();
    const client = createTextClient(scope, (path, init) => init?.method === "POST"
      ? Response.json({ code: "EXTERNAL_AI_CONSENT_REQUIRED", message: "外部のAI事業者へ入力を送る許可が必要です。" }, { status: 403 })
      : f.request(path, init));
    await assert.rejects(client.submit({}, "consent-0001", parent), (error) => error.reason === "external_ai_consent_required" && !(error instanceof TextClientError));
  }
});

const suspendedBody = { code: "AI_FEATURE_SUSPENDED", message: "この園では、このAI Appを一時的に止めています。" };
test("運営が止めた App の 403 は、入力を残す受付拒否として返し、ほかの 403 は権限の拒否のまま", async () => {
  for (const parent of [undefined, "parent-run"]) {
    const f = fixture(); let posts = 0;
    const client = createTextClient(scope, (path, init) => {
      if (init?.method === "POST") { posts++; return Response.json(suspendedBody, { status: 403 }); }
      return f.request(path, init);
    });
    await assert.rejects(client.submit({}, "suspended-0001", parent), (error) => error.reason === "feature_suspended" && !(error instanceof TextClientError));
    assert.equal(posts, 1);
  }
  for (const response of [
    () => Response.json({ ...suspendedBody, code: "FORBIDDEN" }, { status: 403 }),
    () => Response.json({ ...suspendedBody, extra: true }, { status: 403 }),
    () => new Response('{"code":', { status: 403 }),
    () => new Response(null, { status: 403 }),
  ]) {
    const f = fixture();
    const client = createTextClient(scope, (path, init) => init?.method === "POST" ? response() : f.request(path, init));
    await assert.rejects(client.submit({}, "forbidden-0001"), { code: "forbidden" });
  }
});

test("園の AI キーが使えない 403 は、入力を残す受付拒否として返し、園長が確かめることを伝える", async () => {
  const body = { code: ORGANIZATION_AI_KEY_UNAVAILABLE_CODE, message: ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE };
  for (const parent of [undefined, "parent-run"]) {
    const f = fixture();
    const client = createTextClient(scope, (path, init) => init?.method === "POST" ? Response.json(body, { status: 403 }) : f.request(path, init));
    await assert.rejects(client.submit({}, "ai-key-0001", parent), (error) => error.reason === "ai_key_unavailable" && !(error instanceof TextClientError));
  }
  const rejection = { kind: "suspended_rejected", cause: "ai_key_unavailable" };
  assert.equal(textSuspensionMessage({ ...rejection, retry: "explicit" }), "この園では、いまこのAI Appを使えません。園長（管理者）がAIの設定を確かめると使えるようになります。入力と編集内容は保持しています。使えるようになってから、生成ボタンで再試行してください。");
  assert.equal(textSuspensionMessage({ ...rejection, retry: "storage_blocked" }), `${ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE}入力と編集内容は保持しています。送信情報を消去できないため、再送を止めています。`);
});

test("429だけ・不正本文・上限超過を確定拒否へ変えず受付不明に閉じる", async () => {
  const responses = [
    () => Response.json({ ...quotaBody, code: "OTHER" }, { status: 429 }),
    () => Response.json({ code: quotaBody.code }, { status: 429 }),
    () => Response.json({ ...quotaBody, message: "other" }, { status: 429 }),
    () => Response.json({ ...quotaBody, extra: true }, { status: 429 }),
    () => Response.json([quotaBody], { status: 429 }),
    () => new Response('{"code":', { status: 429 }),
    () => new Response(null, { status: 429 }),
    () => Response.json({ ...quotaBody, message: "x".repeat(300_000) }, { status: 429 }),
  ];
  for (const response of responses) {
    const f = fixture(); let posts = 0;
    const client = createTextClient(scope, (path, init) => {
      if (init?.method === "POST") { posts++; return response(); }
      return f.request(path, init);
    });
    await assert.rejects(client.submit({}, "quota-unknown-0001"), { code: "unknown" });
    assert.equal(posts, 1);
  }
});

test("正規quota本文が別statusやDraft操作にあっても受付拒否型を発行しない", async () => {
  for (const status of [400, 401, 403, 409, 503]) {
    const f = fixture();
    const client = createTextClient(scope, (path, init) => init?.method === "POST" ? Response.json(quotaBody, { status }) : f.request(path, init));
    await assert.rejects(client.submit({}, "quota-wrong-status-01"), error => error instanceof TextClientError && error.reason === undefined);
  }
  const f = fixture();
  const client = createTextClient(scope, (path, init) => init?.method === "POST" ? Response.json(quotaBody, { status: 429 }) : f.request(path, init));
  await assert.rejects(client.createDraft("result-1", "quota-draft-0001"), { code: "invalid" });
});

test("quota応答後の本人・園・通信・abort変化は確定拒否へ復帰しない", async () => {
  for (const changed of ["user", "garden", "network", "abort"]) {
    const f = fixture(); let posted = false; const controller = new AbortController();
    const client = createTextClient(scope, (path, init) => {
      if (init?.method === "POST") { posted = true; if (changed === "user") f.changeUser("other-user"); if (changed === "abort") controller.abort(); return Response.json(quotaBody, { status: 429 }); }
      if (posted && changed === "garden" && path === "/api/v1/organizations") return Response.json({ userId: scope.userId, organizations: [] });
      if (posted && changed === "network" && path === "/api/auth/get-session") return new Response(null, { status: 503 });
      return f.request(path, init);
    });
    await assert.rejects(client.submit({}, "quota-post-auth-0001", undefined, controller.signal), error => error instanceof TextClientError && error.mutationMayHaveCommitted === true && error.reason === undefined);
  }
});

test("同意待ちのSessionは入力を消す unauthorized ではなく consent_required として止める", async () => {
  const paths = [];
  const client = createTextClient(scope, async (path) => {
    paths.push(path);
    return Response.json({ code: "CONSENT_REQUIRED", message: "利用規約とプライバシーポリシーへの同意が必要です。" }, { status: 403 });
  });
  await assert.rejects(client.createDraft("result-1", "create-draft-key-0002"), (error) => error instanceof TextClientError && error.code === "consent_required");
  assert.deepEqual(paths, ["/api/auth/get-session"]);
});

test("コピーの記録は選んだ園と成果物 ID だけを送り、本文・ファイル名を送らず、失敗しても投げない", async () => {
  const sent = [];
  const client = createTextClient(scope, async (path, init) => {
    sent.push({ path, init });
    return new Response(null, { status: 204 });
  });
  await client.recordCopy("result-1");
  assert.equal(sent.length, 1, "記録のためにログインや所属を取り直さない");
  assert.equal(sent[0].path, "/api/v1/usage-events");
  assert.equal(sent[0].init.method, "POST");
  assert.equal(sent[0].init.keepalive, true);
  assert.equal(sent[0].init.headers["X-Minori-Organization-Id"], scope.organizationId);
  assert.deepEqual(JSON.parse(sent[0].init.body), { event: "copy", artifact_id: "result-1" });

  await createTextClient(scope, async () => new Response(null, { status: 404 })).recordCopy("result-1");
  await createTextClient(scope, async () => { throw new TypeError("offline"); }).recordCopy("result-1");
  await createTextClient(scope, () => { throw new TypeError("sync failure"); }).recordCopy("result-1");
  const untouched = [];
  await createTextClient(scope, async (path) => { untouched.push(path); return new Response(null, { status: 204 }); }).recordCopy("../result");
  assert.deepEqual(untouched, [], "形の合わない ID は送らない");
});
