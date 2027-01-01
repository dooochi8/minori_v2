import assert from "node:assert/strict";
import test from "node:test";

import { decodeOrganizationCostAttention } from "../packages/contracts/dist/index.js";
import { AI_KEY_SETTINGS_LINK, AI_KEY_SETTINGS_PATH } from "../apps/client/dist/types/app/ai-keys/copy.js";
import { COST_LINES_LINK, COST_LINES_PATH } from "../apps/client/dist/types/app/usage/cost-lines-copy.js";
import { fetchFeatureAvailability } from "../apps/client/dist/types/app/feature-availability.js";
import { homeAiStatus, HOME_APP_READINESS_LABEL } from "../apps/client/dist/types/app/home-ai-status.js";

const ready = (...ids) => ({ kind: "ready", available: new Set(ids) });
const SETTINGS_LINKS = [{ label: AI_KEY_SETTINGS_LINK, path: AI_KEY_SETTINGS_PATH }];
const COST_LINKS = [{ label: COST_LINES_LINK, path: COST_LINES_PATH }];
const NO_KEY_TROUBLE = { blockedFeatureIds: [], failingProviders: [] };
const gardenWith = (overrides) => ({
  kind: "ready", selectedGardenId: "garden-1",
  gardens: [{ id: "garden-1", name: "検証園", slug: "kensho", role: "owner", suspendedFeatureIds: [], aiKeys: NO_KEY_TROUBLE, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false }, ...overrides }],
});
const garden = (...suspendedFeatureIds) => gardenWith({ suspendedFeatureIds });
const gardenOfKind = (kind) => kind === "failed" ? { kind, message: "取得できません" } : { kind };
const APPS = [
  { id: "mail", name: "メール返信", href: "/ai/mail" },
  { id: "nurie", name: "ぬりえ", href: "/ai/nurie" },
  { id: "illust", name: "イラスト", href: "/ai/illust" },
  { id: "unlimited", name: "minori AI", href: null },
  { id: "youroku", name: "指導要録", href: "/ai/youroku" },
  { id: "geki", name: "劇脚本メーカー", href: "/ai/geki" },
  { id: "otayori", name: "お便り", href: null },
];
const ALL_RUNNABLE = APPS.map(({ id }) => id);
const appsWithInput = APPS.map((app) => ({ ...app, href: app.href ?? `/ai/${app.id}` }));
const readinessOf = (status) => status.apps.map(({ app, readiness }) => [app.id, readiness]);

test("カードの札は状態ごとに利用者向けの言葉で出す", () => {
  assert.deepEqual(HOME_APP_READINESS_LABEL, {
    generatable: "生成できます", input_only: "入力のみ", input_open: "入力画面あり", suspended: "一時停止中", ai_key_unavailable: "AIの設定が必要", cost_stopped: "今月は停止中", stop_line_below_one_image: "画像は停止中", search_cost_stopped: "利用額で停止中", garden_required: "園の確認が必要", coming_soon: "準備中",
  });
});

test("全Appが入力画面を持ち、生成でき、園が選ばれているときは告知を出さない", () => {
  const status = homeAiStatus(appsWithInput, ready(...ALL_RUNNABLE), garden());
  assert.equal(status.notice, null);
  assert.ok(status.apps.every(({ readiness }) => readiness === "generatable"));
});

test("どのAppも生成できないときは、Appの名前を並べず、札の「入力のみ」と準備中のAppを分けて伝える", () => {
  const status = homeAiStatus(APPS, ready(), garden());
  assert.deepEqual(status.notice, {
    kind: "generation_pending",
    title: "AI Appの生成は準備中です",
    body: "「入力のみ」のAppは入力画面を開けますが、まだ結果を生成できません。準備中のAppは、まだ開けません。",
    links: [],
  });
  assert.deepEqual(readinessOf(status), [
    ["mail", "input_only"], ["nurie", "input_only"], ["illust", "input_only"], ["unlimited", "coming_soon"],
    ["youroku", "input_only"], ["geki", "input_only"], ["otayori", "coming_soon"],
  ]);
});

test("選んだ園で運営が止めたAppは、生成できると返っても一時停止中として名前を挙げる", () => {
  const status = homeAiStatus(appsWithInput, ready(...ALL_RUNNABLE), garden("mail", "nurie"));
  assert.deepEqual(status.notice, {
    kind: "generation_pending",
    title: "この園で一時停止中のAppがあります",
    body: "メール返信、ぬりえは、この園では一時的に止めています。",
    links: [],
  });
  assert.deepEqual(readinessOf(status).filter(([, readiness]) => readiness !== "generatable"), [["mail", "suspended"], ["nurie", "suspended"]]);
  assert.equal(homeAiStatus(appsWithInput, { kind: "failed" }, garden("mail")).apps[0].readiness, "suspended", "状態を取れなくても止めた App は止めたまま");
  assert.equal(homeAiStatus(appsWithInput, ready(...ALL_RUNNABLE), { kind: "empty" }).apps[0].readiness, "garden_required");
});

test("準備中のAppが混ざる並びでも、止めたAppがあれば告知の見出しは一時停止を先に出す", () => {
  const status = homeAiStatus(APPS, ready(...ALL_RUNNABLE), garden("mail"));
  assert.equal(status.notice.title, "この園で一時停止中のAppがあります");
  assert.match(status.notice.body, /^メール返信は、この園では一時的に止めています。/u);
  assert.match(status.notice.body, /準備中のAppは、まだ開けません。$/u);
});

test("園のキーが無くて使えないAppは名前を挙げ、園長には設定への入口がある告知、ほかの人には園長へ伝える告知にする", () => {
  const aiKeys = { blockedFeatureIds: ["mail", "geki"], failingProviders: [] };
  const statusFor = (role) => homeAiStatus(appsWithInput, ready(...ALL_RUNNABLE), gardenWith({ role, aiKeys }));
  assert.deepEqual(statusFor("owner").notice, {
    kind: "garden_attention",
    title: "園のAIの設定が必要なAppがあります",
    body: "メール返信、劇脚本メーカーは、園のAPIキーが未登録か要確認のため、まだ結果を生成できません。",
    links: SETTINGS_LINKS,
  });
  for (const role of ["admin", "member"]) {
    assert.deepEqual(statusFor(role).notice, {
      kind: "generation_pending",
      title: "園のAIの設定が必要なAppがあります",
      body: "メール返信、劇脚本メーカーは、園のAIの設定が済んでいないため、まだ結果を生成できません。園長（管理者）に伝えてください。",
      links: [],
    });
  }
  assert.deepEqual(readinessOf(statusFor("owner")).filter(([, readiness]) => readiness !== "generatable"), [["mail", "ai_key_unavailable"], ["geki", "ai_key_unavailable"]]);
});

test("運営の一時停止と未公開は、キーが無いことより先に伝える", () => {
  const aiKeys = { blockedFeatureIds: ["mail", "nurie"], failingProviders: [] };
  const status = homeAiStatus(appsWithInput, ready(...ALL_RUNNABLE.filter((id) => id !== "nurie")), gardenWith({ suspendedFeatureIds: ["mail"], aiKeys }));
  assert.deepEqual(readinessOf(status).filter(([, readiness]) => readiness !== "generatable"), [["mail", "suspended"], ["nurie", "input_only"]]);
  assert.equal(status.notice.kind, "generation_pending");
});

test("使えるキーでも直近に失敗が残っていれば、園長に設定を確かめるよう伝える", () => {
  const status = homeAiStatus(appsWithInput, ready(...ALL_RUNNABLE), gardenWith({ aiKeys: { blockedFeatureIds: [], failingProviders: ["anthropic", "google"] } }));
  assert.deepEqual(status.notice, {
    kind: "garden_attention",
    title: "園のAIの設定を確かめてください",
    body: "ClaudeとGeminiで、直近に失敗がありました。設定の画面で理由を確かめてください。",
    links: SETTINGS_LINKS,
  });
  assert.ok(status.apps.every(({ readiness }) => readiness === "generatable"));
});

test("止める額に達した園では、画像のAppに今月は停止中と出し、園長と副管理者に利用状況への入口を出す", () => {
  const statusFor = (role, reached, stopLineBelowOneImage = false) => homeAiStatus(appsWithInput, ready(...ALL_RUNNABLE), gardenWith({ role, aiCost: { reached, stoppedFeatureIds: ["illust", "nurie"], stopLineBelowOneImage } }));
  const stopped = "ぬりえ、イラストは、園の今月の利用額（見積もり）が止める額に達したか、次の1枚で超えるため、来月1日（日本時間）まで作れません。";
  const title = "今月は画像を止めています";
  assert.deepEqual(statusFor("owner", "stop").notice, { kind: "garden_attention", title, body: `${stopped}止める額は、利用状況の画面で変えられます。`, links: COST_LINKS });
  assert.deepEqual(statusFor("admin", "stop").notice, { kind: "garden_attention", title, body: `${stopped}止める額を変えられるのは園長（管理者）だけです。`, links: COST_LINKS });
  assert.deepEqual(statusFor("member", null).notice, { kind: "generation_pending", title, body: `${stopped}止める額を変えられるのは園長（管理者）だけです。`, links: [] });
  assert.deepEqual(readinessOf(statusFor("owner", "stop")).filter(([, readiness]) => readiness !== "generatable"), [["nurie", "cost_stopped"], ["illust", "cost_stopped"]]);
  const lowLine = statusFor("owner", "stop", true);
  assert.equal(lowLine.notice.title, "いまの額の設定では、画像を作れません");
  assert.equal(lowLine.notice.body, "ぬりえ、イラストは、止める額が1枚分の見積もりより低いため作れません。止める額は、利用状況の画面で変えられます。");
  assert.deepEqual(readinessOf(lowLine).filter(([, readiness]) => readiness !== "generatable"), [["nurie", "stop_line_below_one_image"], ["illust", "stop_line_below_one_image"]]);
});

test("止める額で絵本ソムリエも止まったら、止まった App ごとの理由を並べ、止める額の案内は最後に1回だけ出す", () => {
  const apps = [...appsWithInput, { id: "ehon", name: "絵本ソムリエ", href: "/ai/ehon" }];
  const statusFor = (stoppedFeatureIds, stopLineBelowOneImage = false) => homeAiStatus(apps, ready(...ALL_RUNNABLE, "ehon"), gardenWith({ role: "owner", aiCost: { reached: "stop", stoppedFeatureIds, stopLineBelowOneImage } }));
  const remedy = "止める額は、利用状況の画面で変えられます。";
  const search = "絵本ソムリエは、園の今月の利用額（見積もり）が止める額に達したか、次の1回で超えるため、いまは使えません。利用額は、来月1日（日本時間）に0円から数え直します。";
  const onlySearch = statusFor(["ehon"]);
  assert.deepEqual(onlySearch.notice, { kind: "garden_attention", title: "いまは絵本ソムリエを止めています", body: `${search}${remedy}`, links: COST_LINKS });
  assert.deepEqual(readinessOf(onlySearch).filter(([, readiness]) => readiness !== "generatable"), [["ehon", "search_cost_stopped"]]);
  const all = statusFor(["illust", "nurie", "ehon"]);
  assert.equal(all.notice.title, "止める額で作れないAppがあります");
  assert.equal(all.notice.body, `ぬりえ、イラストは、園の今月の利用額（見積もり）が止める額に達したか、次の1枚で超えるため、来月1日（日本時間）まで作れません。${search}${remedy}`);
  const lowLine = statusFor(["illust", "nurie", "ehon"], true);
  assert.equal(lowLine.notice.body, `ぬりえ、イラストは、止める額が1枚分の見積もりより低いため作れません。${search}${remedy}`);
  assert.deepEqual(readinessOf(lowLine).slice(-1), [["ehon", "search_cost_stopped"]], "絵本ソムリエに、画像の額の案内を出さない");
});

test("この画面が知らない段階で止まった園でも、利用状況の画面を開ける園長と副管理者には、その入口を出す", () => {
  const noticeFor = (role, stopLineBelowOneImage) => {
    const aiCost = decodeOrganizationCostAttention({ reached: "stage-from-a-newer-release", stoppedFeatureIds: ["nurie"], stopLineBelowOneImage });
    return homeAiStatus(appsWithInput, ready(...ALL_RUNNABLE), gardenWith({ role, aiCost })).notice;
  };
  const remedies = { owner: /^ぬりえは、.*止める額は、利用状況の画面で変えられます。$/u, admin: /^ぬりえは、.*止める額を変えられるのは園長（管理者）だけです。$/u };
  for (const stopLineBelowOneImage of [false, true]) {
    for (const [role, remedy] of Object.entries(remedies)) {
      const { kind, body, links } = noticeFor(role, stopLineBelowOneImage);
      assert.match(body, remedy);
      assert.deepEqual([role, kind, links], [role, "garden_attention", COST_LINKS]);
    }
    const member = noticeFor("member", stopLineBelowOneImage);
    assert.deepEqual([member.kind, member.links], ["generation_pending", []]);
  }
});

test("段階が職員に届いても、開けない利用状況の画面への入口は出さない", () => {
  for (const reached of ["warning", "stop"]) {
    const { notice } = homeAiStatus(appsWithInput, ready(...ALL_RUNNABLE), gardenWith({ role: "member", aiCost: { reached, stoppedFeatureIds: ["nurie"], stopLineBelowOneImage: false } }));
    assert.deepEqual([reached, notice.kind, notice.links], [reached, "generation_pending", []]);
  }
});

test("選んでいる園が一覧にないときは、ほかの園の額や入口を出さない", () => {
  const aiCost = { reached: "stop", stoppedFeatureIds: ["nurie"], stopLineBelowOneImage: false };
  const { notice } = homeAiStatus(appsWithInput, ready(...ALL_RUNNABLE.filter((id) => id !== "mail")), { ...gardenWith({ aiCost }), selectedGardenId: "garden-left" });
  assert.deepEqual(notice, { kind: "generation_pending", title: "生成の準備中のAppがあります", body: "メール返信は入力画面を開けますが、まだ結果を生成できません。", links: [] });
});

const UNNAMED_STOP_TITLE = "止める額で作れないAppがあります";
const UNNAMED_STOP_BODY = /^園の今月の利用額（見積もり）が、止める額に達したか、次の1回で超えるため、作れないAppがあります。止める額は、利用状況の画面で変えられます。/u;

test("画像のAppがまだ生成できない園でも、止める額に達したことを園長に知らせる", () => {
  const reachedStops = [
    { stoppedFeatureIds: [], stopLineBelowOneImage: false },
    { stoppedFeatureIds: ["illust", "nurie"], stopLineBelowOneImage: false },
    { stoppedFeatureIds: ["illust", "nurie"], stopLineBelowOneImage: true },
  ];
  for (const stop of reachedStops) {
    const { notice } = homeAiStatus(appsWithInput, ready("mail"), gardenWith({ aiCost: { reached: "stop", ...stop } }));
    assert.equal(notice.title, UNNAMED_STOP_TITLE);
    assert.match(notice.body, UNNAMED_STOP_BODY);
  }
});

test("止まったのがこの画面の知らないAppだけなら、作れる画像を作れないと書かない", () => {
  for (const stopLineBelowOneImage of [false, true]) {
    const aiCost = decodeOrganizationCostAttention({ reached: "stop", stoppedFeatureIds: ["app-from-a-newer-release"], stopLineBelowOneImage });
    const status = homeAiStatus(appsWithInput, ready(...ALL_RUNNABLE), gardenWith({ aiCost }));
    assert.ok(status.apps.every(({ readiness }) => readiness === "generatable"));
    assert.equal(status.notice.title, UNNAMED_STOP_TITLE);
    assert.match(status.notice.body, UNNAMED_STOP_BODY);
    assert.doesNotMatch(status.notice.body, /画像/u);
    assert.deepEqual(status.notice.links, COST_LINKS);
  }
});

test("知らせる額に達した園では、どのAppも生成できるまま、園長と副管理者に知らせる", () => {
  for (const role of ["owner", "admin"]) {
    const status = homeAiStatus(appsWithInput, ready(...ALL_RUNNABLE), gardenWith({ role, aiCost: { reached: "warning", stoppedFeatureIds: [], stopLineBelowOneImage: false } }));
    assert.equal(status.notice.title, "今月の利用額が、知らせる額に達しました");
    assert.match(status.notice.body, /知らせる額に達しました。止める額に達すると、ぬりえ、イラスト、絵本ソムリエを止めます。/u);
    assert.deepEqual(status.notice.links, COST_LINKS);
    assert.ok(status.apps.every(({ readiness }) => readiness === "generatable"));
  }
});

test("キーの設定と止める額の両方が要るときは、両方の入口を出す", () => {
  const { notice } = homeAiStatus(appsWithInput, ready(...ALL_RUNNABLE), gardenWith({ aiKeys: { blockedFeatureIds: ["mail"], failingProviders: [] }, aiCost: { reached: "stop", stoppedFeatureIds: ["nurie"], stopLineBelowOneImage: false } }));
  assert.equal(notice.title, "園のAIの設定が必要なAppがあります");
  assert.match(notice.body, /メール返信は、園のAPIキーが未登録か要確認.*ぬりえは、園の今月の利用額/u);
  assert.deepEqual(notice.links, [...SETTINGS_LINKS, ...COST_LINKS]);
});

test("一部だけ生成できるときは、生成できないAppだけを挙げる", () => {
  const status = homeAiStatus(appsWithInput, ready(...ALL_RUNNABLE.filter((id) => id !== "youroku")), garden());
  assert.deepEqual(status.notice, {
    kind: "generation_pending",
    title: "生成の準備中のAppがあります",
    body: "指導要録は入力画面を開けますが、まだ結果を生成できません。",
    links: [],
  });
});

test("入力画面のないAppは、サーバーが生成できると返しても準備中として扱う", () => {
  const status = homeAiStatus(APPS, ready(...ALL_RUNNABLE), garden());
  assert.deepEqual(readinessOf(status).filter(([, readiness]) => readiness === "coming_soon").map(([id]) => id), ["unlimited", "otayori"]);
  assert.equal(status.apps.find(({ app }) => app.id === "geki").readiness, "generatable");
  assert.equal(status.notice.body, "準備中のAppは、まだ開けません。");
});

test("園がない・未接続・取得失敗のときは、機能の公開状態によらず全カードを園の確認待ちにし、実行できないと伝える", () => {
  for (const kind of ["empty", "unconnected", "failed"]) {
    for (const features of [ready(...ALL_RUNNABLE), ready("mail"), ready(), { kind: "failed" }, { kind: "loading" }]) {
      const status = homeAiStatus(appsWithInput, features, gardenOfKind(kind));
      assert.equal(status.notice.kind, "garden_required");
      assert.match(status.notice.body, /所属する園/u);
      assert.ok(status.apps.every(({ readiness }) => readiness === "garden_required"));
    }
  }
});

test("状態の取得に失敗したときは、生成の可否が分からないことと入力はできることを伝える", () => {
  const status = homeAiStatus(APPS, { kind: "failed" }, garden());
  assert.equal(status.notice.kind, "status_failed");
  assert.match(status.notice.body, /入力画面のあるAppは開けます/u);
  assert.deepEqual(readinessOf(status).map(([, readiness]) => readiness), ["input_open", "input_open", "input_open", "coming_soon", "input_open", "input_open", "coming_soon"]);
});

test("確認中は告知を出さず、矛盾する表示を一瞬も出さない", () => {
  assert.equal(homeAiStatus(APPS, { kind: "loading" }, garden()).notice, null);
  assert.equal(homeAiStatus(APPS, ready(), { kind: "loading" }).notice, null);
  assert.deepEqual(readinessOf(homeAiStatus(APPS, { kind: "loading" }, garden())).map(([, readiness]) => readiness),
    ["input_open", "input_open", "input_open", "coming_soon", "input_open", "input_open", "coming_soon"]);
  assert.deepEqual(readinessOf(homeAiStatus(appsWithInput, ready(...ALL_RUNNABLE), { kind: "loading" })).map(([, readiness]) => readiness),
    ALL_RUNNABLE.map(() => "input_open"));
});

test("機能一覧はサーバーの明示trueだけを生成可能にし、不正な応答・401・通信失敗を区別する", async () => {
  const respond = (body, init) => async (url, options) => {
    assert.equal(url, "/api/v1/features");
    assert.equal(options.credentials, "same-origin");
    return Response.json(body, init);
  };
  const okResult = await fetchFeatureAvailability(respond([{ id: "mail", available: true }, { id: "nurie", available: false }, { id: "future-app", available: true }]));
  assert.equal(okResult.kind, "ready");
  assert.deepEqual([...okResult.available], ["mail"]);
  for (const body of [[{ id: "mail", available: "true" }], [{ id: "mail", available: true }, { id: "mail", available: false }], { features: [] }, [{ id: "mail" }], [null], Array.from({ length: 21 }, (_, index) => ({ id: `f${index}`, available: false }))]) {
    assert.deepEqual(await fetchFeatureAvailability(respond(body)), { kind: "failed" });
  }
  assert.deepEqual(await fetchFeatureAvailability(respond({ code: "VERIFIED_SESSION_REQUIRED" }, { status: 401 })), { kind: "unauthorized" });
  assert.deepEqual(await fetchFeatureAvailability(respond({}, { status: 500 })), { kind: "failed" });
  assert.deepEqual(await fetchFeatureAvailability(async () => { throw new Error("offline"); }), { kind: "failed" });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(fetchFeatureAvailability(async () => { throw new DOMException("aborted", "AbortError"); }, controller.signal));
});
