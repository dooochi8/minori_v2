import assert from "node:assert/strict";
import test from "node:test";

import { GARDEN, json } from "./helpers/text-app-server.mjs";
import { KEEPS_WRITING, UNCONFIRMED, revealAndAssertBlank } from "./helpers/unconfirmed-endings.mjs";

const { act, brokenStorage, button, byId, contracts, editorSaved, findAll, gardenSelect, messages, open, passInputCheck, press, sent, type, waitUntil } = await import("./helpers/text-compose-screen.mjs");
const { ALL_APPS, generate } = await import("./helpers/all-app-screens.mjs");
const { ACCEPTANCE_RECOVERY, imageRecovery, textRecovery } = await import("../apps/client/dist/types/app/acceptance-recovery/table.js");

const OTHER_GARDEN = "garden-2";
const CONFIRM = "受付状況を確認";
const RELEASE = "受付不明を解除";
const RECHECK_RUN = "状態を再確認";
const OPERATIONS = {
  confirm: (view) => pressable(button(view.container, CONFIRM)),
  release: (view) => pressable(button(view.container, RELEASE)),
  recheck_run: (view) => pressable(button(view.container, RECHECK_RUN)),
  open_history: ({ container }) => findAll(container, (node) => node.tagName === "A" && node.textContent === "AI結果の履歴を開く").length > 0,
  generate: ({ container }, app) => pressable(button(container, app.generate)),
};
const IMAGE_ENDINGS = {
  "受付状態の食い違い（409）": "acceptance_conflict",
  "内容の誤り（400）": null,
  "通信の失敗": "sends_without_asking_gardens",
  "サーバーの失敗（503）": "acceptance_unknown",
  "送信の切断": "acceptance_unknown",
  "規約の再同意待ち（403）": null,
  "外部AIの許可の取り消し（403）": null,
};

const pressable = (element) => element !== undefined && element.getAttribute("disabled") === null;
const says = ({ container }, text) => container.textContent.includes(text);
const reach = async (view, condition, message = "") => assert.equal(await waitUntil(condition), true, `${message}\n${view.container.textContent.slice(0, 900)}`);
const offered = (view, app) => Object.keys(OPERATIONS).filter((operation) => OPERATIONS[operation](view, app));
const offers = (row) => Object.keys(OPERATIONS).filter((operation) => row.operations.includes(operation));
const posts = ({ server }) => sent(server, /\/ai-runs$|regenerations$/u);

function assertInputsKept({ container }, app) {
  for (const [id, value] of Object.entries(app.inputs)) assert.equal(byId(container, id).value, value, `${id} が残る`);
}

function onScreen(name, app, options, run) {
  test(`${app.featureId}：${name}`, async () => {
    const view = await open(app, options);
    try { await run(view); } finally { view.unmount(); }
  });
}

async function send(view, app) {
  await reach(view, () => button(view.container, app.generate) !== undefined, "生成できる状態になるはず");
  await passInputCheck(view, app);
  await generate(view, app);
}

async function loseAcceptance(view, app) {
  view.server.acceptRun = () => { throw new TypeError("network"); };
  await send(view, app);
  await reach(view, () => button(view.container, CONFIRM) !== undefined, "受付を確かめるボタンが出るはず");
}

async function loseAcceptanceAgain(view, app) {
  view.server.acceptRun = () => { throw new TypeError("network"); };
  await generate(view, app);
  await reach(view, () => button(view.container, CONFIRM) !== undefined, "受付を確かめるボタンが出るはず");
}

async function confirmIntoRefusal(view) {
  view.server.acceptRun = () => json({ code: "IDEMPOTENCY_CONFLICT", message: "食い違い" }, 409);
  await press(button(view.container, CONFIRM));
  await reach(view, () => button(view.container, RELEASE) !== undefined, "解除できるはず");
}

async function assertFocusSettles(view, app) {
  const { container, server } = view;
  await (button(container, "確認へ進む") === undefined ? loseAcceptanceAgain : loseAcceptance)(view, app);
  await confirmIntoRefusal(view);
  await release(view, app);
  server.acceptRun = null;
  if (app.confirmsEverySend) await passInputCheck(view, app);
  await generate(view, app);
  await reach(view, () => editorSaved(container), "下書きができるはず");
  assert.notEqual(document.activeElement.id, Object.keys(app.inputs)[0], "生成が終わっても、最初の欄へ戻さない");
}

async function release(view, app) {
  await press(button(view.container, RELEASE));
  assert.equal(says(view, "次の生成で重複して実行されることがあります。"), true, "重複の可能性を伝えてから解除する");
  await press(button(view.container, "解除する"));
  assert.equal(document.activeElement.id, `${app.featureId}-generate-title`, "次に使う生成の欄へフォーカスを移す");
}

test("回復の表と、ここで確かめる画面は、契約にある生成フォームの全 App をそろえる", () => {
  const ids = contracts.CORE6_FEATURES.filter(({ id }) => contracts.isAiRunFeatureId(id)).map(({ id }) => id).sort();
  assert.deepEqual(Object.keys(ACCEPTANCE_RECOVERY).sort(), ids);
  assert.deepEqual(Object.keys(ALL_APPS).sort(), ids);
});

test("画像でも、文章の App で確かめる終わり方をすべて扱う", () => {
  assert.deepEqual(Object.keys(IMAGE_ENDINGS).sort(), Object.keys(UNCONFIRMED).sort());
});

for (const app of Object.values(ALL_APPS)) {
  const policy = ACCEPTANCE_RECOVERY[app.featureId];

  if (policy.kind === "confirm_then_release") {
    const row = (situation) => textRecovery(app.featureId, situation);

    for (const [ending, { situation, answer, next }] of Object.entries(UNCONFIRMED)) {
      onScreen(`受付の確かめ直しが${ending}に終わっても、入力を残し、解除すればもう一度生成できる`, app, {}, async (view) => {
        const { container, server } = view;
        await loseAcceptance(view, app);
        assert.deepEqual(offered(view, app), offers(row("unasked")), "一度も確かめないうちは、重複しうる解除を出さない");
        assert.equal(says(view, row("unasked").message), true);
        assert.equal(says(view, KEEPS_WRITING), true, "確かめる前から、残っていることと失われる条件を伝える");
        if (row("unasked").focus === "notice") assert.equal(document.activeElement.textContent.includes(row("unasked").message), true, "案内の枠へフォーカスを移す");
        server.intercept = answer;
        await press(button(container, CONFIRM));
        await reach(view, () => says(view, next), "次に押すボタンを伝えるはず");
        assert.equal(document.activeElement.textContent, row(situation).message, "確かめた結果へフォーカスを移す");
        assert.equal(row(situation).message.endsWith(next), true);
        assert.equal(says(view, KEEPS_WRITING), true);
        assert.deepEqual(offered(view, app), offers(row(situation)));
        assertInputsKept(view, app);
        server.intercept = null;
        server.acceptRun = null;
        await release(view, app);
        assertInputsKept(view, app);
        if (app.confirmsEverySend) await passInputCheck(view, app);
        assert.deepEqual(offered(view, app), offers(row("released")));
        await generate(view, app);
        await reach(view, () => editorSaved(container), "解除したら生成できるはず");
        const keys = posts(view).map(({ key }) => key);
        assert.equal(new Set(keys).size, 2, "解除したあとの生成だけが新しい依頼になる");
        assert.notEqual(keys.at(-1), keys[0]);
      });
    }

    onScreen("受付を確かめ直しているあいだは回復の操作を出さず、受け付けられていれば同じ依頼の結果を開く", app, {}, async (view) => {
      await loseAcceptance(view, app);
      let answer;
      const answering = new Promise((resolve) => { answer = resolve; });
      view.server.acceptRun = () => answering;
      await press(button(view.container, CONFIRM), 2);
      assert.deepEqual(offered(view, app), offers(row("confirming")));
      await act(async () => { answer(null); });
      await reach(view, () => editorSaved(view.container), "結果を開くはず");
      const [first, ...again] = posts(view);
      assert.deepEqual(again.map(({ key, body }) => ({ key, body })), [{ key: first.key, body: first.body }]);
    });

    onScreen("確かめ直しがどう断られても、続けて同じ依頼を確かめられ、受け付けられていれば最初の結果を開く", app, {}, async (view) => {
      await loseAcceptance(view, app);
      for (const [ending, { answer, next }] of Object.entries(UNCONFIRMED)) {
        view.server.intercept = answer;
        await press(button(view.container, CONFIRM));
        await reach(view, () => says(view, next), `${ending}のあと、次に押すボタンを伝えるはず`);
      }
      view.server.intercept = null;
      view.server.acceptRun = null;
      await press(button(view.container, CONFIRM));
      await reach(view, () => editorSaved(view.container), "最初の結果を開くはず");
      const [first, ...again] = posts(view);
      const stoppedBeforePost = Object.values(UNCONFIRMED).filter(({ situation }) => situation === "unavailable");
      assert.equal(again.length, Object.keys(UNCONFIRMED).length - stoppedBeforePost.length + 1);
      for (const { key, body } of again) assert.deepEqual({ key, body }, { key: first.key, body: first.body });
    });

    onScreen("最初の送信が外部AIの許可なしで断られたら、受付不明にせず、入力を残してもう一度生成できる", app, {}, async (view) => {
      view.server.intercept = UNCONFIRMED["外部AIの許可の取り消し（403）"].answer;
      await send(view, app);
      await reach(view, () => says(view, contracts.EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE), "許可が要ると伝えるはず");
      assert.deepEqual([button(view.container, CONFIRM), button(view.container, RELEASE)], [undefined, undefined]);
      assertInputsKept(view, app);
      view.server.intercept = null;
      if (app.confirmsEverySend) await passInputCheck(view, app);
      await generate(view, app);
      await reach(view, () => editorSaved(view.container), "もう一度生成できるはず");
      assert.equal(new Set(posts(view).map(({ key }) => key)).size, 2);
    });

    onScreen("送信した本文が残っていなければ解除だけを出し、端末から消せないときは解除せずに理由を出す", app, { pendingKey: "前の依頼", ready: (container) => button(container, RELEASE) !== undefined }, async (view) => {
      const { container } = view;
      assert.deepEqual(offered(view, app), offers(row("body_lost")));
      for (const note of row("body_lost").notes) assert.equal(says(view, note), true);
      await press(button(container, RELEASE));
      const restore = brokenStorage("removeItem");
      try { await press(button(container, "解除する")); } finally { restore(); }
      const failure = "受付不明の情報を解除できませんでした。ブラウザの保存設定を確認してください。解除前の状態を保持しています。";
      assert.equal(messages(container, "alert").includes(failure), true);
      await press(button(container, "解除せず戻る"));
      await press(button(container, RELEASE));
      assert.equal(says(view, failure), false, "開き直した確認に、前の失敗を残さない");
      await press(button(container, "解除せず戻る"));
      await release(view, app);
      assert.deepEqual(offered(view, app), []);
    });

    onScreen("開いた結果の再生成でも、確かめ直しが断られたら解除して、もう一度再生成できる。解除の確認は次の受付不明で勝手に開かない", app, {}, async (view) => {
      const { container, server } = view;
      const again = { ...app, generate: app.generate.replace(/を生成$/u, "を再生成") };
      await send(view, app);
      await reach(view, () => editorSaved(container), "最初の生成は終わるはず");
      for (const [round, ending] of [[1, "受付状態の食い違い（409）"], [2, "外部AIの許可の取り消し（403）"]]) {
        if (app.confirmsEverySend) await passInputCheck(view, app);
        await loseAcceptanceAgain(view, again);
        server.intercept = UNCONFIRMED[ending].answer;
        await press(button(container, CONFIRM));
        await reach(view, () => button(container, RELEASE) !== undefined, `${round} 回目も解除できるはず`);
        assert.equal(button(container, "解除する") === undefined, true, `${round} 回目の確認はまだ開かない`);
        server.intercept = null;
        server.acceptRun = null;
        await release(view, app);
      }
      if (app.confirmsEverySend) await passInputCheck(view, app);
      await generate(view, again);
      await reach(view, () => editorSaved(container) && view.router.state.location.search.includes("run-2"), "解除したら再生成できるはず");
      assert.equal(new Set(posts(view).map(({ key }) => key)).size, 4);
    });
  } else {
    for (const [ending, situation] of Object.entries(IMAGE_ENDINGS)) {
      onScreen(`送信が${ending}に終わっても、入力を残し、次の操作が画面にある`, app, {}, async (view) => {
        view.server.intercept = UNCONFIRMED[ending].answer;
        await send(view, app);
        if (situation === "sends_without_asking_gardens") {
          await reach(view, () => view.router.state.location.search.includes("runId="), "園を読み直さずに受け付けられるはず");
          assert.deepEqual([posts(view).length, button(view.container, CONFIRM)], [1, undefined]);
          return;
        }
        const expected = situation === null ? ["generate"] : offers(imageRecovery(situation));
        await reach(view, () => offered(view, app).join() === expected.join(), `${expected.join("・")}が出るはず`);
        if (situation !== null) assert.equal(says(view, imageRecovery(situation).message), true);
        assertInputsKept(view, app);
      });
    }

    for (const [ending, situation] of [["受付状態の食い違い（409）", "regeneration_conflict"], ["送信の切断", "acceptance_unknown"]]) {
      onScreen(`開いた結果の再生成が${ending}に終わっても、表のとおりの操作を出す`, app, {}, async (view) => {
        const again = { ...app, generate: `別の${app.generate}` };
        view.server.runOverrides = { status: "failed", outcome: { kind: "failed", code: "PROVIDER_FAILED" }, result: null, artifact_ids: [], updated_at: "2026-12-30T00:00:00.000Z", input: null };
        await send(view, app);
        await reach(view, () => OPERATIONS.generate(view, again), "最初の生成は終わるはず");
        view.server.intercept = UNCONFIRMED[ending].answer;
        await generate(view, again);
        await reach(view, () => says(view, imageRecovery(situation).message), "次の操作を伝えるはず");
        assert.deepEqual(offered(view, again), offers(imageRecovery(situation)));
        assertInputsKept(view, app);
      });
    }
  }

  for (const [status, reason] of [[403, "forbidden"], [404, "not_found"]]) {
    const handling = policy.refusedRun[reason];
    onScreen(`実行結果を開けない（${status}）とき、表のとおりに消して閉じるか、次の操作を出す`, app, { gardens: [GARDEN, OTHER_GARDEN] }, async (view) => {
      const { container, server } = view;
      let refusals = 0;
      server.intercept = ({ method, path }) => {
        if (method !== "GET" || !path.startsWith("/ai-runs/")) return undefined;
        refusals += 1;
        return json({ code: reason.toUpperCase(), message: "表示できません。" }, status);
      };
      await send(view, app);
      const startOver = async (name) => {
        await reach(view, () => button(container, name) !== undefined, `「${name}」があるはず`);
        server.intercept = null;
        await press(button(container, name));
        await reach(view, () => button(container, "確認へ進む") !== undefined || OPERATIONS.generate(view, app), "入力の画面へ戻るはず");
        assert.equal(document.activeElement.id, Object.keys(app.inputs)[0], "最初の欄へフォーカスを移す");
      };
      const formClosed = () => reach(view, () => findAll(container, (node) => node.tagName === "FORM").length === 0, "入力の欄を閉じるはず");
      const outcomes = {
        erase_and_close: async () => {
          await formClosed();
          assert.equal(messages(container, "alert").includes("この園・本人で実行結果を確認できません。入力と編集内容を破棄しました。"), true);
          await startOver("新しく入力する");
          await revealAndAssertBlank(container, app, { byId, type });
          await assertFocusSettles(view, app);
        },
        close_keeping_input: async () => {
          await formClosed();
          assert.equal(messages(container, "alert").includes("この園・本人で実行結果を確認できません。入力した内容は保持しています。もう一度生成する前に、AI結果の履歴で、今回の生成が残っていないか確認してください。"), true);
          assert.equal(OPERATIONS.open_history(view), true, "重ねて生成する前に履歴を確かめられる");
          await type(gardenSelect(container), OTHER_GARDEN);
          await press(button(container, "編集を続ける"));
          await startOver("入力に戻る");
          assertInputsKept(view, app);
          await reach(view, () => OPERATIONS.generate(view, app), "戻ったら生成できるはず");
          await assertFocusSettles(view, app);
        },
        return_to_input: async () => {
          await startOver("新しく生成する");
          assertInputsKept(view, app);
          await reach(view, () => OPERATIONS.generate(view, app), "戻ったら生成できるはず");
          await assertFocusSettles(view, app);
        },
        start_new: async () => {
          await reach(view, () => OPERATIONS.generate(view, app), "新しく生成できるはず");
          assert.deepEqual(offered(view, app), offers(imageRecovery("run_unreadable")));
          assertInputsKept(view, app);
        },
        recheck_run: async () => {
          await reach(view, () => OPERATIONS.recheck_run(view), "確かめ直せるはず");
          assert.deepEqual(offered(view, app), offers(imageRecovery("run_unread")));
          assertInputsKept(view, app);
        },
      };
      await reach(view, () => refusals > 0, "結果を読むはず");
      await waitUntil(() => refusals > 1, { attempts: 20 });
      assert.equal(refusals, 1, "断られた結果を、操作していないのに読み直さない");
      await outcomes[handling === "erase_and_close" ? handling : handling.instead]();
    });
  }
}

test("mail：元の結果を見られないとき、ログインの確かめ直しを繰り返さずに理由を出す", async () => {
  let refusals = 0;
  const refuse = (server) => {
    server.intercept = ({ method, path }) => {
      if (method !== "GET" || !path.startsWith("/ai-runs/")) return undefined;
      refusals += 1;
      return json({ code: "FORBIDDEN", message: "表示できません。" }, 403);
    };
  };
  const view = await open(ALL_APPS.mail, { search: `?sourceRunId=run-1&organizationId=${GARDEN}`, prepare: refuse, ready: (container) => container.textContent.includes("現在の本人・園の範囲では元の結果を確認できません。") });
  try {
    await waitUntil(() => refusals > 1, { attempts: 20 });
    assert.equal(refusals, 1);
  } finally { view.unmount(); }
});

test("mail：元の結果が別の園のものだったら、消して閉じたあと、元の結果を出さずに新しく入力できる", async () => {
  const fromOtherGarden = (server) => { server.runOverrides = { organization_id: OTHER_GARDEN }; };
  const view = await open(ALL_APPS.mail, { search: `?sourceRunId=run-1&organizationId=${GARDEN}`, prepare: fromOtherGarden, ready: (container) => button(container, "新しく入力する") !== undefined });
  try {
    await press(button(view.container, "新しく入力する"));
    await reach(view, () => button(view.container, "確認へ進む") !== undefined, "入力の画面へ戻るはず");
    assert.equal(document.activeElement.id, "mail-original-email");
    assert.equal(await waitUntil(() => button(view.container, "新しく入力する") !== undefined, { attempts: 20 }), false, "もう一度閉じない");
    view.server.runOverrides = {};
    await send(view, ALL_APPS.mail);
    await reach(view, () => editorSaved(view.container), "下書きができるはず");
  } finally { view.unmount(); }
});
