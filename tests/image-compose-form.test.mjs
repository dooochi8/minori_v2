import assert from "node:assert/strict";
import test from "node:test";

import { CONSENT_REQUIRED_CODE } from "../packages/contracts/dist/index.js";
import { GARDEN, USER, json } from "./helpers/text-app-server.mjs";

const { act, button, byId, findAll, open, passInputCheck, press, submitForm, submitFormTwiceBeforeRender, type, waitUntil } = await import("./helpers/text-compose-screen.mjs");
const { default: Nurie } = await import("../apps/client/dist/types/app/routes/nurie.js");
const { default: Illust } = await import("../apps/client/dist/types/app/routes/illust.js");

const FAILED_RUN = { status: "failed", outcome: { kind: "failed", code: "PROVIDER_FAILED" }, artifact_ids: [], result: null, updated_at: "2026-12-30T00:00:00.000Z", input: null };
const SCREENS = [
  {
    Screen: Nurie, featureId: "nurie", name: "ぬりえ", generated: {},
    inputs: { "nurie-theme": "  ぞう  ", "nurie-target-age": "3〜4歳" }, sent: { theme: "  ぞう  ", target_age: "3〜4歳" },
    generate: "ぬりえを生成", regenerate: "別のぬりえを生成", described: { "nurie-theme": null, "nurie-target-age": null }, description: "誤りの文だけで、注意書きを重ねない",
    unconfirmed: "状態の再確認が必要です", consentRequired: "状態の再確認が必要です",
    policy: "確認してから、ぬりえを1枚生成します", privacyNotice: "テーマに児童の氏名、連絡先、顔や姿を特定できる内容が含まれていないか確認してください。", unavailable: "ぬりえを生成（準備中）", ready: "下の生成ボタンで入力を送信し、ぬりえを作成します。",
  },
  {
    Screen: Illust, featureId: "illust", name: "イラスト", generated: {},
    inputs: { "illust-content": "  園庭の大きな木  ", "illust-style": "やわらかい水彩\n" }, sent: { content: "園庭の大きな木", style: "やわらかい水彩" },
    generate: "イラストを生成", regenerate: "別のイラストを生成", described: { "illust-content": "illust-privacy-note", "illust-style": "illust-privacy-note" }, description: "注意書きを指す",
    unconfirmed: "実行状態の確認が必要です", consentRequired: "実行状態の確認が必要です",
    policy: "確認してから、イラストを1枚生成します", privacyNotice: "児童本人を再現する依頼には対応できません。", unavailable: "イラストを生成（準備中）", ready: "下の生成ボタンで、確認した内容と画風を送信します。",
  },
];

const runId = `?runId=run-9&organizationId=${GARDEN}`;
const posts = ({ server }) => server.requests.map(({ path, body }) => ({ path, body }));
const sendButton = ({ container }, { featureId }) => findAll(container, (node) => node.tagName === "BUTTON" && node.getAttribute("aria-describedby") === `${featureId}-generation-note`)[0];
const note = ({ container }, { featureId }) => byId(container, `${featureId}-generation-note`).textContent;
const assertHistoryGuide = (view, app) => {
  assert.equal(note(view, app), "生成を受け付けたか確認できません。もう一度送る前に、「AI結果の履歴を開く」から、今回の生成が履歴に残っていないか確認してください。履歴へ移ると、入力した内容は消えます。");
  assert.match(resultPanel(view).textContent, /もう一度送る前に、AI結果の履歴で、今回の生成が残っていないか確認してください。/u);
  assertOffers(view, { recheck: false, history: true });
};
const disabled = (element) => element.getAttribute("disabled") !== null;
const reach = async (view, condition) => assert.ok(await waitUntil(condition), view.container.textContent.slice(0, 600));
const RECHECK_GUIDE = /^「状態を再確認」で元の実行を確認してから、再生成してください。入力内容は保持しています。$/u;
const START_NEW = "新しく生成するときは、入力内容を確認してから、生成ボタンを押してください。";
const MISSING = () => "見つからない実行です。読み直しても変わりません。";
const OTHER_GARDEN = () => "このURLの実行は、いまの園では開けません。読み直しても変わりません。";
const OTHER_FEATURE = (app) => `${app.name}の実行ではありません。読み直しても変わりません。元の結果はAI結果の履歴で探せます。`;
const unreadablePanel = (why) => `この実行は、この画面では開けません${why}AI結果の履歴を開く`;
const openedRunAnswers = (answer) => (server) => { server.intercept = ({ method, path }) => method === "GET" && path === "/ai-runs/run-9" ? answer() : undefined; };
const openedRun = (overrides) => openedRunAnswers(() => json({ run_id: "run-9", parent_run_id: null, organization_id: GARDEN, user_id: USER, feature_id: "nurie", settlement_status: "settled", ...FAILED_RUN, ...overrides }));
const UNREADABLE_RUNS = [
  { name: "別の園", why: OTHER_GARDEN, search: "?runId=run-9&organizationId=garden-other" },
  { name: "園の指定がない", why: OTHER_GARDEN, search: "?runId=run-9" },
  { name: "別の機能", why: OTHER_FEATURE, search: runId, prepare: openedRun({ feature_id: "mail" }) },
  { name: "応答の園が違う", why: OTHER_GARDEN, search: runId, prepare: openedRun({ organization_id: "garden-other" }) },
  { name: "見つからない", why: MISSING, search: runId, prepare: openedRunAnswers(() => json({ error: { code: "RUN_NOT_FOUND" } }, 404)) },
  { name: "形の正しくない", why: MISSING, search: `?runId=${encodeURIComponent("実行 9")}&organizationId=${GARDEN}` },
];
const resultPanel = ({ container }) => findAll(container, (node) => node.getAttribute?.("aria-live") === "polite" && /compose-layout__result/u.test(node.getAttribute("class") ?? ""))[0];
const historyLinks = (view) => findAll(resultPanel(view), (node) => node.tagName === "A" && node.getAttribute("href") === `/runs?organizationId=${GARDEN}`);
const assertOffers = (view, { recheck, history }) => {
  const check = button(view.container, "状態を再確認");
  assert.deepEqual({ recheck: check !== undefined && !disabled(check), history: historyLinks(view).length === 1 }, { recheck, history }, resultPanel(view).textContent);
};
const detailAnswers = (answer) => (server) => { server.intercept = ({ method, path }) => method === "GET" && path.startsWith("/ai-runs/") ? answer() : undefined; };

for (const app of SCREENS) {
  const { featureId } = app;

  test(`${featureId}：確認を終えるまで送らず、終えたら確認した入力をそのまま1回だけ送る`, async () => {
    const view = await open(app);
    try {
      const { container } = view;
      await reach(view, () => container.textContent.includes(app.policy));
      for (const [id, value] of Object.entries(app.inputs)) await type(byId(container, id), value);
      await submitForm(container);
      await press(button(container, "確認へ進む"));
      await submitForm(container);
      assert.deepEqual(posts(view), []);
      await press(button(container, "確認して続ける"));
      assert.equal(container.textContent.includes(app.ready), true);
      assert.equal(sendButton(view, app).textContent, app.generate);
      assert.equal(sendButton(view, app).getAttribute("type"), "submit");
      await submitForm(container);
      await submitForm(container);
      await reach(view, () => view.router.state.location.search.includes("runId=run-1"));
      assert.deepEqual(posts(view), [{ path: `/organizations/${GARDEN}/ai-runs`, body: { feature_id: featureId, input: app.sent, file_ids: [] } }]);
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：終わった実行からは、元の実行を親にして再生成する`, async () => {
    const view = await open(app, { search: runId, prepare: (server) => { server.runOverrides = FAILED_RUN; } });
    try {
      await reach(view, () => sendButton(view, app).textContent === app.regenerate);
      await passInputCheck(view, app);
      await submitForm(view.container);
      assert.deepEqual(posts(view), [{ path: `/organizations/${GARDEN}/ai-runs`, body: { feature_id: featureId, input: app.sent, file_ids: [], parent_run_id: "run-9" } }]);
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：受付の成否が分からないあいだは「${app.unconfirmed}」が押せず、送り直さない`, async () => {
    const view = await open(app, { prepare: (server) => { server.acceptRun = () => json({ error: { code: "INTERNAL" } }, 500); } });
    try {
      await reach(view, () => view.container.textContent.includes(app.policy));
      await passInputCheck(view, app);
      await submitForm(view.container);
      await reach(view, () => sendButton(view, app).textContent === app.unconfirmed && disabled(sendButton(view, app)));
      assertHistoryGuide(view, app);
      await submitForm(view.container);
      assert.equal(posts(view).length, 1);
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：再生成の受付の成否が分からないあいだも、画面にない「状態を再確認」ではなく履歴を案内する`, async () => {
    const view = await open(app, { search: runId, prepare: (server) => { server.runOverrides = FAILED_RUN; server.acceptRun = () => json({ error: { code: "INTERNAL" } }, 500); } });
    try {
      await reach(view, () => sendButton(view, app).textContent === app.regenerate);
      await passInputCheck(view, app);
      await submitForm(view.container);
      await reach(view, () => sendButton(view, app).textContent === app.unconfirmed && disabled(sendButton(view, app)));
      assertHistoryGuide(view, app);
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：開いた実行を読めないときは、状態の再確認を案内し、その操作が画面にある`, async () => {
    const view = await open(app, { search: runId, prepare: detailAnswers(() => json({ error: { code: "INTERNAL" } }, 500)) });
    try {
      await reach(view, () => sendButton(view, app).textContent === app.unconfirmed && disabled(sendButton(view, app)));
      assert.match(note(view, app), RECHECK_GUIDE);
      assertOffers(view, { recheck: true, history: true });
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：読めなかった実行を「状態を再確認」で読み直せたら、再生成できる`, async () => {
    let readable = false;
    const view = await open(app, { search: runId, prepare: (server) => { server.runOverrides = FAILED_RUN; detailAnswers(() => readable ? undefined : json({ error: { code: "INTERNAL" } }, 500))(server); } });
    try {
      await reach(view, () => sendButton(view, app).textContent === app.unconfirmed);
      await passInputCheck(view, app);
      assert.equal(disabled(sendButton(view, app)), true);
      readable = true;
      await press(button(view.container, "状態を再確認"));
      await reach(view, () => sendButton(view, app).textContent === app.regenerate && !disabled(sendButton(view, app)));
      await submitForm(view.container);
      assert.deepEqual(posts(view).map(({ body }) => body.parent_run_id), ["run-9"]);
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：再生成をはっきり断られたら、元の実行の再確認を案内し、その操作が画面にある`, async () => {
    const view = await open(app, { search: runId, prepare: (server) => { server.runOverrides = FAILED_RUN; server.acceptRun = () => json({ error: { code: "RATE_LIMITED" } }, 429); } });
    try {
      await reach(view, () => sendButton(view, app).textContent === app.regenerate);
      await passInputCheck(view, app);
      await submitForm(view.container);
      await reach(view, () => view.container.textContent.includes("利用上限に達しました。"));
      assert.deepEqual([sendButton(view, app).textContent, disabled(sendButton(view, app))], [app.unconfirmed, true]);
      assert.match(note(view, app), RECHECK_GUIDE);
      assertOffers(view, { recheck: true, history: false });
      await press(button(view.container, "状態を再確認"));
      await reach(view, () => sendButton(view, app).textContent === app.regenerate && !disabled(sendButton(view, app)));
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：成否がまだ決まらない実行では、状態の再確認を案内し、その操作が画面にある`, async () => {
    const view = await open(app, { search: runId, prepare: (server) => { server.runOverrides = { ...FAILED_RUN, outcome: null }; } });
    try {
      await reach(view, () => sendButton(view, app).textContent === app.unconfirmed && disabled(sendButton(view, app)));
      assert.match(note(view, app), RECHECK_GUIDE);
      assertOffers(view, { recheck: true, history: false });
    } finally {
      view.unmount();
    }
  });

  for (const { name, search } of [{ name: "まだ実行のない画面", search: "" }, { name: "開けない実行の URL", search: "?runId=run-9&organizationId=garden-other" }]) {
    test(`${featureId}：${name}で、画面が変わる前に続けて2回送っても、受付は1回だけ`, async () => {
      const view = await open(app, { search });
      try {
        await passInputCheck(view, app);
        await submitFormTwiceBeforeRender(view.container);
        await reach(view, () => view.router.state.location.search.includes("runId=run-1"));
        assert.equal(posts(view).length, 1);
      } finally {
        view.unmount();
      }
    });
  }

  for (const { name, why, search, prepare } of UNREADABLE_RUNS) {
    test(`${featureId}：${name}実行の URL では、読み直しても変わらないと伝え、そのまま新しく生成できる`, async () => {
      const view = await open(app, { search, prepare });
      try {
        await reach(view, () => resultPanel(view).textContent === unreadablePanel(`${why(app)}${START_NEW}`));
        assertOffers(view, { recheck: false, history: true });
        assert.equal(sendButton(view, app).textContent, app.generate);
        await passInputCheck(view, app);
        await submitForm(view.container);
        await submitForm(view.container);
        await reach(view, () => new URLSearchParams(view.router.state.location.search).get("runId") === "run-1");
        assert.equal(new URLSearchParams(view.router.state.location.search).get("organizationId"), GARDEN);
        assert.deepEqual(posts(view), [{ path: `/organizations/${GARDEN}/ai-runs`, body: { feature_id: featureId, input: app.sent, file_ids: [] } }]);
      } finally {
        view.unmount();
      }
    });
  }

  test(`${featureId}：生成できないときに開けない実行の URL を開いたら、新しい生成は案内しない`, async () => {
    const view = await open(app, { available: false, search: "?runId=run-9&organizationId=garden-other", ready: (container) => button(container, app.unavailable) !== undefined });
    try {
      await reach(view, () => resultPanel(view).textContent === unreadablePanel(OTHER_GARDEN()));
      assert.equal(disabled(sendButton(view, app)), true);
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：開けない実行の URL から送って断られても、そのまま送り直せる`, async () => {
    const view = await open(app, { search: "?runId=run-9&organizationId=garden-other", prepare: (server) => { server.acceptRun = () => json({ error: { code: "RATE_LIMITED" } }, 429); } });
    try {
      await reach(view, () => resultPanel(view).textContent.includes(START_NEW));
      await passInputCheck(view, app);
      await submitForm(view.container);
      await reach(view, () => resultPanel(view).textContent.includes("利用上限に達しました。"));
      assert.equal(button(view.container, "状態を再確認") === undefined, true);
      assert.deepEqual([sendButton(view, app).textContent, disabled(sendButton(view, app))], [app.generate, false]);
      await submitForm(view.container);
      assert.equal(posts(view).length, 2);
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：開けない実行の URL から送って受付の成否が分からないときは、送り直さない`, async () => {
    const view = await open(app, { search: "?runId=run-9&organizationId=garden-other", prepare: (server) => { server.acceptRun = () => json({ error: { code: "INTERNAL" } }, 500); } });
    try {
      await reach(view, () => resultPanel(view).textContent.includes(START_NEW));
      await passInputCheck(view, app);
      await submitForm(view.container);
      await reach(view, () => sendButton(view, app).textContent === app.unconfirmed && disabled(sendButton(view, app)));
      assertHistoryGuide(view, app);
      await submitForm(view.container);
      assert.equal(posts(view).length, 1);
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：いま受け付けた実行が見つからなくなっても、そのまま新しく生成できる`, async () => {
    const view = await open(app, { prepare: detailAnswers(() => json({ error: { code: "RUN_NOT_FOUND" } }, 404)) });
    try {
      await reach(view, () => view.container.textContent.includes(app.policy));
      await passInputCheck(view, app);
      await submitForm(view.container);
      await reach(view, () => resultPanel(view).textContent.includes(START_NEW) && !disabled(sendButton(view, app)));
      await submitForm(view.container);
      assert.deepEqual(posts(view).map(({ body }) => body.parent_run_id), [undefined, undefined]);
    } finally {
      view.unmount();
    }
  });

  for (const [name, search] of [["新しい生成", ""], ["再生成", runId]]) {
    test(`${featureId}：${name}の受付が 409 で断られたら、同じ欄から履歴を開ける`, async () => {
      const view = await open(app, { search, prepare: (server) => { server.runOverrides = FAILED_RUN; server.acceptRun = () => json({ error: { code: "IDEMPOTENCY_CONFLICT" } }, 409); } });
      try {
        await reach(view, () => sendButton(view, app).textContent === (search === "" ? app.generate : app.regenerate));
        await passInputCheck(view, app);
        await submitForm(view.container);
        await reach(view, () => resultPanel(view).textContent.includes(search === "" ? "実行の受付を確認できませんでした。AI結果の履歴を確認してください。" : "実行の受付を確認できませんでした。元の実行状態を再確認してから、再生成してください。入力内容は保持しています。"));
        assertOffers(view, { recheck: search !== "", history: true });
      } finally {
        view.unmount();
      }
    });
  }

  test(`${featureId}：確認を終えたあと「入力に戻る」で、書いた内容を残したまま最初の欄へ戻る`, async () => {
    const view = await open(app);
    try {
      await reach(view, () => view.container.textContent.includes(app.policy));
      await passInputCheck(view, app);
      await press(button(view.container, "入力に戻る"));
      const [first] = Object.keys(app.inputs);
      assert.equal(document.activeElement?.id, first);
      assert.equal(byId(view.container, `${featureId}-confirmed-title`) === undefined, true);
      assert.deepEqual(Object.fromEntries(Object.keys(app.inputs).map((id) => [id, byId(view.container, id).value])), app.inputs);
      assert.equal(disabled(sendButton(view, app)), true);
      await submitForm(view.container);
      assert.deepEqual(posts(view), []);
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：再同意が要って実行を読めないときは「${app.consentRequired}」と出す`, async () => {
    const view = await open(app, { search: runId, prepare: detailAnswers(() => json({ code: CONSENT_REQUIRED_CODE, message: "再同意が必要です。" }, 403)) });
    try {
      await reach(view, () => sendButton(view, app).textContent === app.consentRequired);
      assert.equal(disabled(sendButton(view, app)), true);
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：欄の読み上げの説明は${app.description}`, async () => {
    const view = await open(app);
    try {
      const described = Object.fromEntries(Object.keys(app.described).map((id) => [id, byId(view.container, id).getAttribute("aria-describedby")]));
      assert.deepEqual(described, app.described);
      assert.match(byId(view.container, `${featureId}-privacy-note`).textContent, /^入力内容は確認後、生成時に送信します。.*入力しないでください。$/u);
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：生成できない状態でも確認までは進め、生成は始まらないと伝えて送らない`, async () => {
    const view = await open(app, { available: false, ready: (container) => button(container, app.unavailable) !== undefined });
    try {
      await passInputCheck(view, app);
      const title = byId(view.container, `${featureId}-confirmed-title`);
      assert.equal(findAll(view.container, (node) => node.getAttribute?.("aria-labelledby") === title.id)[0].textContent.startsWith("入力内容を確認しました利用できる状態になるまで、生成は始まりません。"), true);
      assert.equal(title.parentNode.getAttribute("class"), "compose-card__heading", "見出しのフォーカスの枠は文字の幅にする");
      assert.equal(view.container.textContent.includes(app.policy), false);
      assert.equal(disabled(sendButton(view, app)), true);
      await submitForm(view.container);
      assert.deepEqual(posts(view), []);
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：受付を待つあいだは、欄も「入力に戻る」も変えられない`, async () => {
    const view = await open(app, { prepare: (server) => { server.acceptRun = () => new Promise(() => {}); } });
    try {
      await reach(view, () => view.container.textContent.includes(app.policy));
      await passInputCheck(view, app);
      const controls = () => [
        ...Object.keys(app.inputs).map((id) => byId(view.container, id)),
        ...findAll(view.container, (node) => node.tagName === "BUTTON" && node.textContent === "入力に戻る"),
      ];
      assert.equal(controls().length, Object.keys(app.inputs).length + 1);
      assert.deepEqual(controls().map(disabled), controls().map(() => false));
      await submitForm(view.container);
      assert.equal(posts(view).length, 1);
      assert.deepEqual(controls().map(disabled), controls().map(() => true));
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：開いた実行を読み込むあいだは、確認へ進めない`, async () => {
    const view = await open(app, { search: runId, prepare: detailAnswers(() => new Promise(() => {})) });
    try {
      await reach(view, () => disabled(button(view.container, "確認へ進む")));
      assert.deepEqual([Object.keys(app.inputs).every((id) => disabled(byId(view.container, id))), disabled(sendButton(view, app))], [true, true]);
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：電話番号を書くと、画面ごとの注意文に加えて電話番号の手がかりを出す`, async () => {
    const view = await open(app);
    try {
      for (const [id, value] of Object.entries(app.inputs)) await type(byId(view.container, id), value);
      const [written] = Object.keys(app.inputs);
      await type(byId(view.container, written), "連絡先は090-1234-5678");
      await press(button(view.container, "確認へ進む"));
      const card = findAll(view.container, (node) => node.getAttribute?.("aria-labelledby") === `${featureId}-privacy-title`)[0].textContent;
      assert.deepEqual([card.includes(app.privacyNotice), card.includes("電話番号")], [true, true], card);
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：入力があるまま画面を移ると、破棄する前に確かめる`, async () => {
    const view = await open(app);
    try {
      const dialog = () => findAll(view.container, (node) => node.tagName === "DIALOG").some((node) => node.open === true);
      const [written] = Object.keys(app.inputs);
      await type(byId(view.container, written), app.inputs[written]);
      await act(async () => { await view.router.navigate("/runs"); });
      assert.deepEqual([dialog(), view.router.state.location.pathname], [true, `/ai/${featureId}`]);
    } finally {
      view.unmount();
    }
  });
}
