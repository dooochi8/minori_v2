import assert from "node:assert/strict";
import test from "node:test";

import { EXTERNAL_AI_CONSENT_REQUIRED_CODE, EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE } from "../packages/contracts/dist/index.js";
import { GARDEN, USER, json, organizations, textAppServer } from "./helpers/text-app-server.mjs";

const { APPS, act, brokenStorage, button, byId, findAll, messages, open, passInputCheck, press, submitForm, waitUntil } = await import("./helpers/text-compose-screen.mjs");
const { externalAiConsentRecord, renderSignedInRoute } = await import("./helpers/garden-route.mjs");
const { withExternalAiConsent } = await import("./helpers/external-ai-consent.mjs");
const { useImageGeneration } = await import("../apps/client/dist/types/app/image-generation/hooks.js");
const { default: Nurie } = await import("../apps/client/dist/types/app/routes/nurie.js");
const { default: Illust } = await import("../apps/client/dist/types/app/routes/illust.js");

const ALLOW = "許可してAIを使う";
const CONFIRM_AGAIN = "もう一度確認する";
const NEEDED_NOTE = `${EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE}上の「${ALLOW}」を押すと、入力した内容を残したまま生成できます。`;
const UNCONFIRMED_NOTE = `外部のAI事業者へ送る許可を確認できません。上の「${CONFIRM_AGAIN}」から確かめてください。入力した内容は残ります。`;
const RELOAD_NOTE = `${EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE}上の案内のとおり、画面を再読み込みしてください。入力した内容は消えるため、必要なら先に写しておいてください。`;
const RECORDED_STATUS = "外部のAI事業者へ送る許可を記録しました。";
const RELOAD_REFUSALS = [
  { refused: "説明が新しくなっていた", answer: () => json({ code: "CONSENT_VERSION_OUTDATED", message: "文書の版が新しくなりました。" }, 409), message: "説明が新しくなりました。画面を再読み込みしてから、もう一度許可してください。" },
  { refused: "規約への同意が必要だった", answer: () => json({ code: "CONSENT_REQUIRED", message: "同意が必要です。" }, 403), message: "利用規約とプライバシーポリシーへの同意が必要です。画面を再読み込みしてください。" },
];
const SCREENS = [
  { Screen: Nurie, featureId: "nurie", generated: {}, inputs: { "nurie-theme": "ぞう", "nurie-target-age": "3〜4歳" }, sent: { theme: "ぞう", target_age: "3〜4歳" }, name: "ぬりえ" },
  { Screen: Illust, featureId: "illust", generated: {}, inputs: { "illust-content": "園庭の大きな木", "illust-style": "やわらかい水彩" }, sent: { content: "園庭の大きな木", style: "やわらかい水彩" }, name: "イラスト" },
];
const FAILED_RUN = { status: "failed", outcome: { kind: "failed", code: "PROVIDER_FAILED" }, artifact_ids: [], result: null, updated_at: "2026-12-30T00:00:00.000Z", input: null };
const OPENED_RUNS = [
  { opened: "終わった実行", generate: ({ name }) => `別の${name}を生成`, sent: { parent_run_id: "run-9" } },
  { opened: "見つからない実行", generate: ({ name }) => `${name}を生成`, sent: {}, run: () => json({ error: { code: "RUN_NOT_FOUND" } }, 404) },
];
const search = `?runId=run-9&organizationId=${GARDEN}`;

const NOT_ALLOWED = () => json({ consents: [] });
const ALLOWED = () => json({ consents: [externalAiConsentRecord(USER)] });
const RECORDED = () => json(externalAiConsentRecord(USER), 201);
const UNREADABLE = () => json({}, 503);

const disabled = (element) => element.getAttribute("disabled") !== null;

async function openRun(app, { run, ...answers }) {
  const consent = { list: NOT_ALLOWED, record: RECORDED, ...answers };
  const view = await open(app, {
    search,
    prepare: (server) => {
      server.runOverrides = FAILED_RUN;
      server.intercept = ({ method, path }) => {
        if (path === "/consents") return method === "POST" ? consent.record() : consent.list();
        return path === "/ai-runs/run-9" ? run?.() : undefined;
      };
    },
  });
  assert.ok(await waitUntil(() => !disabled(button(view.container, "確認へ進む"))), "開いた実行を読み終えるはず");
  return { ...view, consent };
}

const sendButton = ({ container }, { featureId }) => findAll(container, (node) => node.tagName === "BUTTON" && node.getAttribute("aria-describedby") === `${featureId}-generation-note`)[0];
const note = ({ container }, { featureId }) => byId(container, `${featureId}-generation-note`).textContent;
const written = ({ container }, { inputs }) => Object.fromEntries(Object.keys(inputs).map((id) => [id, byId(container, id)?.value]));
const runPosts = ({ server }) => server.requests.filter(({ path }) => path.endsWith("/ai-runs")).map(({ body }) => body);
const assertShows = async (view, app, label) => assert.ok(await waitUntil(() => sendButton(view, app)?.textContent === label), `「${label}」が出るはず: ${sendButton(view, app)?.textContent}`);
const assertHeld = async (view, app, { label, guide }) => {
  await assertShows(view, app, label);
  assert.equal(disabled(sendButton(view, app)), true, "許可がまだの間は、生成ボタンを押せない");
  assert.equal(note(view, app), guide);
  await submitForm(view.container);
  assert.deepEqual(runPosts(view), [], "許可がまだの間は、受付へ送らない");
  assert.deepEqual(written(view, app), app.inputs);
};

for (const app of SCREENS) {
  const needed = { label: `${app.name}を生成（許可が必要）`, guide: NEEDED_NOTE };

  for (const { opened, generate, sent, run } of OPENED_RUNS) {
    test(`${app.featureId}：${opened}の URL で許可がまだなら、同じ画面の「${ALLOW}」を案内し、許可したら書いた入力のまま生成できる`, async () => {
      const view = await openRun(app, { run });
      try {
        assert.ok(await waitUntil(() => button(view.container, ALLOW) !== undefined));
        await passInputCheck(view, app);
        await assertHeld(view, app, needed);

        await press(button(view.container, ALLOW));
        await assertShows(view, app, generate(app));
        assert.equal(button(view.container, ALLOW), undefined);
        assert.equal(document.activeElement.textContent, RECORDED_STATUS, "消えたボタンの代わりに、記録したことの知らせへフォーカスを移す");
        assert.deepEqual(written(view, app), app.inputs, "許可しても、書いた入力は消えない");
        assert.equal(disabled(sendButton(view, app)), false, "確認をやり直さずに生成できる");
        await submitForm(view.container);
        assert.deepEqual(runPosts(view), [{ feature_id: app.featureId, input: app.sent, file_ids: [], ...sent }]);
      } finally {
        view.unmount();
      }
    });
  }

  test(`${app.featureId}：許可を記録できなかったときは、入力を残したまま、もう一度許可できる`, async () => {
    const view = await openRun(app, { record: UNREADABLE });
    try {
      assert.ok(await waitUntil(() => button(view.container, ALLOW) !== undefined));
      await passInputCheck(view, app);
      await press(button(view.container, ALLOW));
      assert.ok(await waitUntil(() => messages(view.container, "alert").includes("許可を記録できませんでした。時間をおいて再度お試しください。")));
      await assertHeld(view, app, needed);

      view.consent.record = RECORDED;
      await press(button(view.container, ALLOW));
      await assertShows(view, app, `別の${app.name}を生成`);
      assert.deepEqual(written(view, app), app.inputs);
    } finally {
      view.unmount();
    }
  });

  for (const { refused, answer, message } of RELOAD_REFUSALS) {
    test(`${app.featureId}：${refused}ため許可を記録できないときは、入力が残るとは言わず、再読み込みを案内する`, async () => {
      const view = await openRun(app, { record: answer });
      try {
        assert.ok(await waitUntil(() => button(view.container, ALLOW) !== undefined));
        await passInputCheck(view, app);
        await press(button(view.container, ALLOW));
        assert.ok(await waitUntil(() => messages(view.container, "alert").includes(message)), view.container.textContent.slice(0, 600));
        await assertHeld(view, app, { ...needed, guide: RELOAD_NOTE });

        view.consent.record = () => new Promise(() => undefined);
        await press(button(view.container, ALLOW));
        assert.ok(await waitUntil(() => button(view.container, "記録しています…") !== undefined));
        assert.equal(document.activeElement.textContent, "記録しています…", "送っている間も、押したボタンからフォーカスを外さない");
        assert.equal(note(view, app), RELOAD_NOTE, "返事を待つ間も、入力が残るとは言わない");
      } finally {
        view.unmount();
      }
    });
  }

  test(`${app.featureId}：許可の記録を読めないときは「${CONFIRM_AGAIN}」を案内し、読めたら入力のまま生成できる`, async () => {
    const view = await openRun(app, { list: UNREADABLE });
    try {
      assert.ok(await waitUntil(() => button(view.container, CONFIRM_AGAIN) !== undefined));
      await passInputCheck(view, app);
      await assertHeld(view, app, { label: `${app.name}を生成（許可が未確認）`, guide: UNCONFIRMED_NOTE });

      view.consent.list = ALLOWED;
      await press(button(view.container, CONFIRM_AGAIN));
      await assertShows(view, app, `別の${app.name}を生成`);
      assert.deepEqual(written(view, app), app.inputs);
      assert.equal(disabled(sendButton(view, app)), false);
    } finally {
      view.unmount();
    }
  });

  test(`${app.featureId}：許可を確かめている間は、生成できるか確認中と伝えて送らない`, async () => {
    const view = await openRun(app, { list: () => new Promise(() => undefined) });
    try {
      await passInputCheck(view, app);
      await assertHeld(view, app, { label: "生成できるか確認中…", guide: "生成できるか確認しています。" });
    } finally {
      view.unmount();
    }
  });

  test(`${app.featureId}：開いている間に別のタブで許可を取り消したときは、許可のボタンが画面にないので、開き直しを案内する`, async () => {
    const view = await openRun(app, { list: ALLOWED });
    try {
      await assertShows(view, app, `別の${app.name}を生成`);
      await passInputCheck(view, app);
      view.server.acceptRun = () => json({ code: EXTERNAL_AI_CONSENT_REQUIRED_CODE, message: EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE }, 403);
      await submitForm(view.container);
      assert.ok(await waitUntil(() => view.container.textContent.includes("画面を開き直して許可してから、もう一度お試しください。")));
      assert.equal(button(view.container, ALLOW), undefined);
      assert.deepEqual(written(view, app), app.inputs);
    } finally {
      view.unmount();
    }
  });
}

test("許可の返事を待つ間に入力欄へ移った人からは、フォーカスを奪わない", async () => {
  const [app] = SCREENS;
  const answering = Promise.withResolvers();
  const view = await openRun(app, { record: () => answering.promise });
  try {
    assert.ok(await waitUntil(() => button(view.container, ALLOW) !== undefined));
    await press(button(view.container, ALLOW));
    const [field] = Object.keys(app.inputs);
    await act(async () => { byId(view.container, field).focus(); });
    await act(async () => { answering.resolve(RECORDED()); });
    assert.ok(await waitUntil(() => messages(view.container, "status").includes(RECORDED_STATUS)));
    assert.equal(document.activeElement.id, field);
  } finally {
    view.unmount();
  }
});

test("文章の作成画面：実行の URL で書いた入力は、許可しても消えない", async () => {
  const app = APPS["製作レシピ"];
  const view = await openRun(app, {});
  try {
    assert.ok(await waitUntil(() => button(view.container, ALLOW) !== undefined));
    await passInputCheck(view, app);
    await press(button(view.container, ALLOW));
    assert.ok(await waitUntil(() => button(view.container, ALLOW) === undefined));
    assert.deepEqual(written(view, app), app.inputs);
  } finally {
    view.unmount();
  }
});

test("文章の作成画面：許可がまだのまま断られたあと、同じ画面で許可したら、開き直しの案内を消して入力のまま送れる", async () => {
  const app = APPS["製作レシピ"];
  const view = await openRun(app, {});
  const asksToReopen = () => view.container.textContent.includes("画面を開き直して許可してから、もう一度生成してください。");
  try {
    assert.ok(await waitUntil(() => button(view.container, ALLOW) !== undefined));
    await passInputCheck(view, app);
    view.server.acceptRun = () => json({ code: EXTERNAL_AI_CONSENT_REQUIRED_CODE, message: EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE }, 403);
    await submitForm(view.container);
    assert.ok(await waitUntil(asksToReopen), view.container.textContent.slice(0, 900));

    const [{ answer, message }] = RELOAD_REFUSALS;
    view.consent.record = answer;
    await press(button(view.container, ALLOW));
    assert.ok(await waitUntil(() => messages(view.container, "alert").includes(message)));
    assert.equal(asksToReopen(), true, "許可できていない間は、断られた理由を消さない");
    view.consent.record = RECORDED;

    await press(button(view.container, ALLOW));
    assert.ok(await waitUntil(() => button(view.container, ALLOW) === undefined));
    assert.equal(asksToReopen(), false, "もう許可したので、開き直しを案内しない");
    assert.deepEqual(written(view, app), app.inputs);
    assert.equal(disabled(button(view.container, app.regenerate)), false);
  } finally {
    view.unmount();
  }
});

test("画像の生成は、画面のボタンを通らずに頼まれても、許可があると分かるまで受付へ送らない", async () => {
  for (const [standing, sent] of [["granted", 1], ["needed", 0], ["reload_needed", 0], ["unavailable", 0]]) {
    const server = textAppServer("nurie", {});
    const seen = {};
    const observe = (generation) => { seen.generation = generation; };
    const Generation = () => {
      observe(useImageGeneration({ organizationId: GARDEN, userId: USER, featureId: "nurie", gardenStop: null, onGardenStopped: () => {} }));
      return null;
    };
    const expected = { granted: "available", needed: "external_ai_needed", reload_needed: "external_ai_reload", unavailable: "external_ai_unconfirmed" }[standing];
    const view = await renderSignedInRoute(withExternalAiConsent(Generation, standing), "/ai/nurie", organizations(), () => seen.generation?.availability === expected, { respond: server.respond });
    try {
      assert.ok(view.ready, `${standing}: ${seen.generation?.availability}`);
      await act(async () => { await seen.generation.submit({ theme: "ぞう" }); });
      assert.equal(runPosts({ server }).length, sent, standing);
    } finally {
      view.unmount();
    }
  }
});

test("文章の作成画面：送信情報を消せずに再送を止めている間は、許可しても、その理由を消さない", async () => {
  const app = APPS["製作レシピ"];
  const view = await openRun(app, {});
  const restore = brokenStorage("removeItem");
  const saysWhyHeld = () => view.container.textContent.includes("送信情報を消去できないため、再送を止めています。");
  try {
    assert.ok(await waitUntil(() => button(view.container, ALLOW) !== undefined));
    await passInputCheck(view, app);
    view.server.acceptRun = () => json({ code: EXTERNAL_AI_CONSENT_REQUIRED_CODE, message: EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE }, 403);
    await submitForm(view.container);
    assert.ok(await waitUntil(saysWhyHeld), view.container.textContent.slice(0, 900));
    await press(button(view.container, ALLOW));
    assert.ok(await waitUntil(() => messages(view.container, "status").includes(RECORDED_STATUS)));
    assert.equal(saysWhyHeld(), true);
  } finally {
    restore();
    view.unmount();
  }
});
